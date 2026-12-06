// Immich fork: not part of Fotufilm. Our own stages, joined to Fotufilm's graph by Hooks.h. Their
// parameters are the FOTUFILM_CONFIG_IMMICH slots (config-layout.json); every stage is the
// identity, bit for bit, when its parameters are zero. The request fields they serve are in
// engine/request/README.md.
//
// Only arithmetic that every backend rounds alike is used where it can be (no transcendental in
// the grain at all), so the browser's WebGPU and wasm builds and the Linux JIT agree.
#pragma once

#include <Halide.h>

#include "../Stages/Math.h"
#include "../Stages/Random.h"
#include "FotufilmConfigLayout.h"

namespace fotufilm::immich {

/// Linear RGB, three expressions for one pixel.
struct RGB {
    Halide::Expr r, g, b;
};

inline Halide::Expr slot(Halide::ImageParam &configuration, Halide::Expr index) {
    return configuration(FOTUFILM_CONFIG_IMMICH + index);
}

/// Where each version-3 stage's slots start in the block, as engine/request/immich-controls.mjs
/// `SLOTS` writes them (its tests and the stage check, engine/scripts/test-stages.sh, pin both).
namespace slots {
constexpr int kCurveSamples = 257;
constexpr int kCurveOn = 14, kCurve = 15;
constexpr int kHslOn = kCurve + 3 * kCurveSamples, kHsl = kHslOn + 1;
constexpr int kMixOn = kHsl + 24, kMix = kMixOn + 1;
constexpr int kToningOn = kMix + 8, kToning = kToningOn + 1;
constexpr int kCalibrationOn = kToning + 7, kCalibration = kCalibrationOn + 1;
constexpr int kVignetteOn = kCalibration + 10, kVignette = kVignetteOn + 1;
constexpr int kCount = kVignette + 6;
static_assert(kCount == FOTUFILM_CONFIG_IMMICH_COUNT, "the IMMICH block's size");
} // namespace slots

/// The film grain's and mottle's Poisson limits, exp(−λ) as the host computed it (slots 12, 13),
/// for `poisson_sample`; zero where the host wrote none, and the kernel computes it.
inline Halide::Expr grain_limit(Halide::ImageParam &configuration) { return slot(configuration, 12); }
inline Halide::Expr mottle_limit(Halide::ImageParam &configuration) { return slot(configuration, 13); }

namespace detail {

inline Halide::Expr smoothstep01(Halide::Expr t) {
    Halide::Expr s = Halide::clamp(t, 0.0f, 1.0f);
    return s * s * (3.0f - 2.0f * s);
}

/// tanh by its [3/2] Padé form, held to ±1 past |z| = 3 where the form turns back.
inline Halide::Expr soft_tanh(Halide::Expr z) {
    Halide::Expr c = Halide::clamp(z, -3.0f, 3.0f);
    return c * (27.0f + c * c) / (27.0f + 9.0f * c * c);
}

/// A uniform value in [-1, 1) for one lattice point.
inline Halide::Expr lattice(Halide::Expr ix, Halide::Expr iy, Halide::Expr seed, int layer) {
    Halide::Expr hash = pixel_hash(ix, iy, seed, Halide::Expr(layer));
    return Halide::cast<float>(hash >> 8) * (2.0f / 16777216.0f) - 1.0f;
}

/// Value noise: the lattice's values blended with smoothstep weights at (u, v).
inline Halide::Expr value_noise(Halide::Expr u, Halide::Expr v, Halide::Expr seed, int layer) {
    Halide::Expr fu = Halide::floor(u), fv = Halide::floor(v);
    Halide::Expr ix = Halide::cast<int32_t>(fu), iy = Halide::cast<int32_t>(fv);
    Halide::Expr tu = smoothstep01(u - fu), tv = smoothstep01(v - fv);
    Halide::Expr top = lattice(ix, iy, seed, layer)
        + tu * (lattice(ix + 1, iy, seed, layer) - lattice(ix, iy, seed, layer));
    Halide::Expr bottom = lattice(ix, iy + 1, seed, layer)
        + tu * (lattice(ix + 1, iy + 1, seed, layer) - lattice(ix, iy + 1, seed, layer));
    return top + tv * (bottom - top);
}

/// Linear Display P3's luminance weights.
constexpr float kP3R = 0.2289746f, kP3G = 0.6917385f, kP3B = 0.0792869f;

inline Halide::Expr p3_luminance(const RGB &c) { return kP3R * c.r + kP3G * c.g + kP3B * c.b; }

inline RGB chosen(Halide::Expr on, const RGB &staged, const RGB &input) {
    return {Halide::select(on, staged.r, input.r), Halide::select(on, staged.g, input.g),
            Halide::select(on, staged.b, input.b)};
}

/// sin and cos by their Taylor series, exact to float within ±π/4, so every backend agrees.
inline Halide::Expr series_sin(Halide::Expr a) {
    Halide::Expr a2 = a * a;
    return a * (1.0f - a2 / 6.0f * (1.0f - a2 / 20.0f * (1.0f - a2 / 42.0f * (1.0f - a2 / 72.0f))));
}
inline Halide::Expr series_cos(Halide::Expr a) {
    Halide::Expr a2 = a * a;
    return 1.0f - a2 / 2.0f * (1.0f - a2 / 12.0f * (1.0f - a2 / 30.0f * (1.0f - a2 / 56.0f)));
}

/// HSV hue in degrees, 0–360, and HSV saturation, of linear RGB; a grey has hue 0, saturation 0.
struct Hue {
    Halide::Expr degrees, saturation;
};
inline Hue hue_of(const RGB &c) {
    using Halide::Expr;
    Expr top = Halide::max(c.r, Halide::max(c.g, c.b));
    Expr bottom = Halide::min(c.r, Halide::min(c.g, c.b));
    Expr chroma = top - bottom;
    Expr safe = Halide::max(chroma, 1.0e-20f);
    Expr h = Halide::select(top == c.r, (c.g - c.b) / safe,
                            top == c.g, (c.b - c.r) / safe + 2.0f,
                            (c.r - c.g) / safe + 4.0f) * 60.0f;
    h = Halide::select(h < 0.0f, h + 360.0f, h);
    Expr grey = chroma <= 0.0f || top <= 0.0f;
    return {Halide::select(grey, 0.0f, h),
            Halide::select(grey, 0.0f, Halide::min(chroma / Halide::max(top, 1.0e-20f), 1.0f))};
}

/// Lightroom's eight bands: centre hues, degrees.
constexpr float kBandCentres[8] = {0, 30, 60, 120, 180, 240, 270, 300};

/// Each band's weight at `hue`: a smoothstep from 1 at its centre to 0 at its neighbours', so the
/// two bands either side of a hue always sum to 1.
inline Halide::Expr band_weight(Halide::Expr hue, int band) {
    const float centre = kBandCentres[band];
    const float before = band == 0 ? kBandCentres[7] - 360.0f : kBandCentres[band - 1];
    const float after = band == 7 ? kBandCentres[0] + 360.0f : kBandCentres[band + 1];
    Halide::Expr d = hue - centre;
    d = Halide::select(d > 180.0f, d - 360.0f, d < -180.0f, d + 360.0f, d);
    Halide::Expr t = Halide::select(d >= 0.0f, d / (after - centre), -d / (centre - before));
    return smoothstep01(1.0f - t);
}

/// Σ over the bands of weight × the band's value at `base + band * stride`.
inline Halide::Expr banded(Halide::ImageParam &configuration, Halide::Expr hue, int base, int stride) {
    Halide::Expr sum = 0.0f;
    for (int band = 0; band < 8; ++band)
        sum += band_weight(hue, band) * slot(configuration, base + band * stride);
    return sum;
}

inline Halide::Expr srgb_encode(Halide::Expr v, bool approximate) {
    return Halide::select(v <= 0.0031308f, v * 12.92f,
                          1.055f * fs_pow(Halide::max(v, 0.0031308f), 1.0f / 2.4f, approximate) - 0.055f);
}
inline Halide::Expr srgb_decode(Halide::Expr v, bool approximate) {
    return Halide::select(v <= 0.04045f, v * (1.0f / 12.92f),
                          fs_pow((Halide::max(v, 0.04045f) + 0.055f) * (1.0f / 1.055f), 2.4f, approximate));
}

} // namespace detail

/// Lightroom's calibration, on scene-linear Rec. 2020 before the film: the host's 3×3 matrix (each
/// primary turned and its chroma scaled, white kept; engine/request/immich-controls.mjs), then the
/// shadow tint, green (−) to magenta (+), weighted toward the tones two to five stops below
/// mid-grey as exposed.
inline RGB calibration(Halide::ImageParam &configuration, RGB scene) {
    using Halide::Expr;
    auto m = [&](int i) { return slot(configuration, slots::kCalibration + i); };
    RGB turned{m(0) * scene.r + m(1) * scene.g + m(2) * scene.b,
               m(3) * scene.r + m(4) * scene.g + m(5) * scene.b,
               m(6) * scene.r + m(7) * scene.g + m(8) * scene.b};
    constexpr float kLumaR = 0.2627f, kLumaG = 0.6780f, kLumaB = 0.0593f;
    Expr metered = (kLumaR * turned.r + kLumaG * turned.g + kLumaB * turned.b)
        * configuration(FOTUFILM_CONFIG_EXPOSURE_GAIN) * (1.0f / 0.18f);
    // 1 at a thirty-second of mid-grey and below, 0 from a quarter of it up.
    Expr shadow = 1.0f - detail::smoothstep01((metered - 1.0f / 32.0f) * (1.0f / (0.25f - 1.0f / 32.0f)));
    Expr tint = m(9) * shadow;
    RGB tinted{turned.r * (1.0f + 0.1f * tint), turned.g * (1.0f - 0.2f * tint),
               turned.b * (1.0f + 0.1f * tint)};
    return detail::chosen(slot(configuration, slots::kCalibrationOn) != 0.0f, tinted, scene);
}

/// Lightroom's tone curve, on linear Display P3: each channel's encoded value (the sRGB transfer)
/// read through the host's table for that channel (257 samples over 0–1, linear between them).
/// Above 1 a channel keeps its distance from the table's end; below 0 it keeps its negative part.
inline RGB tone_curve(Halide::ImageParam &configuration, RGB in, bool approximate) {
    using Halide::Expr;
    auto through = [&](Expr value, int channel) {
        Expr encoded = detail::srgb_encode(Halide::max(value, 0.0f), approximate);
        Expr inside = Halide::min(encoded, 1.0f);
        Expr position = inside * float(slots::kCurveSamples - 1);
        Expr index = Halide::clamp(Halide::cast<int32_t>(Halide::floor(position)), 0, slots::kCurveSamples - 2);
        Expr fraction = position - Halide::cast<float>(index);
        Expr base = slots::kCurve + channel * slots::kCurveSamples + index;
        Expr low = slot(configuration, base), high = slot(configuration, base + 1);
        Expr curved = low + fraction * (high - low) + (encoded - inside);
        return detail::srgb_decode(curved, approximate) + Halide::min(value, 0.0f);
    };
    RGB out{through(in.r, 0), through(in.g, 1), through(in.b, 2)};
    return detail::chosen(slot(configuration, slots::kCurveOn) != 0.0f, out, in);
}

/// Lightroom's HSL, on linear Display P3. A colour's hue picks its bands; hue turns it about the
/// neutral axis by the bands' shift (degrees), then moves it along the axis (the same amount on
/// every channel, so its HSV hue stays) to keep its luminance, and where that leaves a channel below
/// the lower of 0 and the colour's own lowest channel, its chroma about its luminance is scaled down
/// just enough to lift it there; saturation scales its chroma about its luminance; luminance moves
/// its light by up to 1.5 stops, scaled by its saturation.
inline RGB hsl(Halide::ImageParam &configuration, RGB in, bool approximate) {
    using Halide::Expr;
    detail::Hue hue = detail::hue_of(in);
    Expr shift = detail::banded(configuration, hue.degrees, slots::kHsl, 3) * (3.14159265f / 180.0f);
    Expr chroma_scale = 1.0f + detail::banded(configuration, hue.degrees, slots::kHsl + 1, 3);
    Expr stops = detail::banded(configuration, hue.degrees, slots::kHsl + 2, 3) * 1.5f * hue.saturation;
    // Turned about (1, 1, 1): Rodrigues, the colour's part off the axis being perpendicular to it.
    Expr mean = (in.r + in.g + in.b) * (1.0f / 3.0f);
    Expr dr = in.r - mean, dg = in.g - mean, db = in.b - mean;
    Expr c = detail::series_cos(shift), s = detail::series_sin(shift) * 0.57735027f;
    RGB turned{mean + dr * c + (db - dg) * s, mean + dg * c + (dr - db) * s, mean + db * c + (dg - dr) * s};
    Expr y = detail::p3_luminance(in);
    Expr lift = y - detail::p3_luminance(turned);
    RGB level{turned.r + lift, turned.g + lift, turned.b + lift};
    Expr floor = Halide::min(0.0f, Halide::min(in.r, Halide::min(in.g, in.b)));
    Expr lowest = Halide::min(level.r, Halide::min(level.g, level.b));
    // Within 0–1, and 1 where the floor is kept: no division can blow up.
    Expr fit = Halide::select(lowest < floor,
                              Halide::clamp((y - floor) / Halide::max(y - lowest, 1.0e-20f), 0.0f, 1.0f), 1.0f);
    Expr gain = fs_exp(stops * 0.6931472f, approximate);
    auto finish = [&](Expr level_channel) {
        return (y + (level_channel - y) * (fit * chroma_scale)) * gain;
    };
    RGB out{finish(level.r), finish(level.g), finish(level.b)};
    return detail::chosen(slot(configuration, slots::kHslOn) != 0.0f, out, in);
}

/// Lightroom's black-and-white mix, on linear Display P3: the colour's luminance, moved by up to a
/// stop by its bands' mix values, scaled by its saturation, on all three channels.
inline RGB black_and_white(Halide::ImageParam &configuration, RGB in, bool approximate) {
    using Halide::Expr;
    detail::Hue hue = detail::hue_of(in);
    Expr stops = detail::banded(configuration, hue.degrees, slots::kMix, 1) * hue.saturation;
    Expr grey = detail::p3_luminance(in) * fs_exp(stops * 0.6931472f, approximate);
    return detail::chosen(slot(configuration, slots::kMixOn) != 0.0f, RGB{grey, grey, grey}, in);
}

/// Lightroom's split toning, on linear Display P3: each channel multiplied by the shadow colour
/// in the shadows and the highlight colour in the highlights (the host's multipliers, luminance 1),
/// crossing over around the middle of the encoded tone scale, moved by the balance.
inline RGB split_toning(Halide::ImageParam &configuration, RGB in) {
    using Halide::Expr;
    auto t = [&](int i) { return slot(configuration, slots::kToning + i); };
    Expr tone = Halide::sqrt(Halide::clamp(detail::p3_luminance(in), 0.0f, 1.0f));
    Expr pivot = 0.5f - 0.35f * t(6);
    Expr highlight = detail::smoothstep01((tone - (pivot - 0.3f)) * (1.0f / 0.6f));
    Expr shadow = 1.0f - highlight;
    RGB out{in.r * (shadow * t(0) + highlight * t(3)), in.g * (shadow * t(1) + highlight * t(4)),
            in.b * (shadow * t(2) + highlight * t(5))};
    return detail::chosen(slot(configuration, slots::kToningOn) != 0.0f, out, in);
}

/// Lightroom's post-crop vignette, on linear Display P3. A pixel's distance from the frame's centre
/// (1 at the corners) is an ellipse of the frame's shape at roundness 0, moving toward a circle
/// (+) or a rectangle (−); the falloff starts further out the higher the midpoint, and is wider the
/// more feather. Highlight and colour priority multiply the light (a darkening vignette spares
/// bright areas by `highlights`, by the brightest channel and by luminance respectively); paint
/// overlay mixes toward black or white. `x` and `y` are the buffer's own pixel; slots 0 and 1 say
/// where the buffer sits in the frame.
inline RGB vignette(Halide::ImageParam &configuration, RGB in, Halide::Expr x, Halide::Expr y) {
    using Halide::Expr;
    auto v = [&](int i) { return slot(configuration, slots::kVignette + i); };
    Expr amount = v(0), midpoint = v(1), roundness = v(2), feather = v(3), highlights = v(4),
         style = v(5);
    Expr width = configuration(FOTUFILM_CONFIG_FRAME_WIDTH);
    Expr height = configuration(FOTUFILM_CONFIG_FRAME_HEIGHT);
    Expr fx = (Halide::cast<float>(x) + slot(configuration, 0) + 0.5f) / width * 2.0f - 1.0f;
    Expr fy = (Halide::cast<float>(y) + slot(configuration, 1) + 0.5f) / height * 2.0f - 1.0f;
    Expr ellipse = Halide::sqrt((fx * fx + fy * fy) * 0.5f);
    Expr shortest = Halide::min(width, height);
    Expr cx = fx * width / shortest, cy = fy * height / shortest;
    Expr circle = Halide::sqrt((cx * cx + cy * cy)
                               / ((width * width + height * height) / (shortest * shortest)));
    Expr box = Halide::max(Halide::abs(fx), Halide::abs(fy));
    Expr distance = Halide::select(roundness >= 0.0f, ellipse + roundness * (circle - ellipse),
                                   ellipse - roundness * (box - ellipse));
    Expr spread = 0.05f + 0.6f * feather;
    Expr centre = 0.25f + 0.6f * midpoint;
    Expr reach = detail::smoothstep01((distance - (centre - 0.5f * spread)) / spread);
    Expr bright = Halide::clamp(Halide::select(style == 1.0f, Halide::max(in.r, Halide::max(in.g, in.b)),
                                               detail::p3_luminance(in)), 0.0f, 1.0f);
    Expr factor = 1.0f + amount * reach;
    Expr spared = Halide::select(amount < 0.0f, factor + (1.0f - factor) * highlights * bright, factor);
    Expr paint = Halide::abs(amount) * reach;
    Expr target = Halide::select(amount < 0.0f, 0.0f, 1.0f);
    RGB multiplied{in.r * spared, in.g * spared, in.b * spared};
    RGB painted{in.r + (target - in.r) * paint, in.g + (target - in.g) * paint,
                in.b + (target - in.b) * paint};
    RGB out{Halide::select(style == 3.0f, painted.r, multiplied.r),
            Halide::select(style == 3.0f, painted.g, multiplied.g),
            Halide::select(style == 3.0f, painted.b, multiplied.b)};
    return detail::chosen(slot(configuration, slots::kVignetteOn) != 0.0f, out, in);
}

/// Our finishing stages on linear Display P3, after the print (and our grain), in Lightroom's order:
/// the tone curve, HSL, the black-and-white mix, split toning, the vignette. Each is the input,
/// bit for bit, while its switch slot is zero.
inline RGB finish(Halide::ImageParam &configuration, RGB display, Halide::Expr x, Halide::Expr y,
                  bool approximate) {
    RGB out = tone_curve(configuration, display, approximate);
    out = hsl(configuration, out, approximate);
    out = black_and_white(configuration, out, approximate);
    out = split_toning(configuration, out);
    return vignette(configuration, out, x, y);
}

/// Lightroom's Contrast, Whites and Blacks, on scene-linear Rec.2020 before the film. Each moves a
/// pixel's light by a number of stops that depends on how bright the pixel is as exposed (its
/// luminance with the exposure gain, against mid-grey), so colour ratios are kept:
///   Contrast scales the tone scale about mid-grey, by up to half again at ±100, easing off four
///   stops either side; Whites moves the tones from one to four stops above mid-grey by up to 1.5
///   stops; Blacks moves those from two to six stops below it by up to 1.5 stops.
inline RGB light_tone(Halide::ImageParam &configuration, RGB scene, bool approximate) {
    using Halide::Expr;
    Expr contrast = slot(configuration, 2), whites = slot(configuration, 3),
         blacks = slot(configuration, 4);
    constexpr float kLumaR = 0.2627f, kLumaG = 0.6780f, kLumaB = 0.0593f;
    Expr metered = (kLumaR * scene.r + kLumaG * scene.g + kLumaB * scene.b)
        * configuration(FOTUFILM_CONFIG_EXPOSURE_GAIN) * (1.0f / 0.18f);
    Expr t = fs_log(Halide::max(metered, 1.0e-6f), approximate) * (1.0f / 0.6931472f);
    constexpr float kWindow = 4.0f;
    Expr stops = contrast * (0.5f * kWindow) * detail::soft_tanh(t * (1.0f / kWindow))
        + whites * 1.5f * detail::smoothstep01((t - 1.0f) * (1.0f / 3.0f))
        + blacks * 1.5f * detail::smoothstep01((-2.0f - t) * (1.0f / 4.0f));
    Expr gain = approximate ? Halide::fast_exp(stops * 0.6931472f) : Halide::pow(2.0f, stops);
    Expr off = contrast == 0.0f && whites == 0.0f && blacks == 0.0f;
    return {Halide::select(off, scene.r, scene.r * gain),
            Halide::select(off, scene.g, scene.g * gain),
            Halide::select(off, scene.b, scene.b * gain)};
}

/// Lightroom's profile Amount for the film, on linear Display P3 after the print: the film's print
/// blended with `plain`, the scene printed with no film (as Film off prints it), by
/// strength = 1 + slot 10 (slot 10 holds (Amount − 100) / 100): 0 is the plain print, 1 the
/// film, 2 the film's difference from it doubled. Slot 10 at zero is the film, bit for bit.
inline RGB film_strength(Halide::ImageParam &configuration, RGB film, RGB plain) {
    using Halide::Expr;
    Expr offset = slot(configuration, 10);
    Expr strength = 1.0f + offset;
    Expr off = offset == 0.0f;
    return {Halide::select(off, film.r, plain.r + strength * (film.r - plain.r)),
            Halide::select(off, film.g, plain.g + strength * (film.g - plain.g)),
            Halide::select(off, film.b, plain.b + strength * (film.b - plain.b))};
}

/// Our grain, on linear Display P3 after the print: Lightroom's Amount, Size and Roughness, with
/// or without a film. Monochrome value noise in frame pixels, so a tile matches the same pixels
/// developed whole, scaled to the frame's short edge so it keeps its look at every size:
///   Size sets the grain's cell, 0.5 to 2.5 pixels of a 4000-pixel short edge; Roughness mixes in
///   a second layer at half the cell; Amount sets its strength, at most 50% either way of a
///   midtone's light, less toward black and white. `x` and `y` are the buffer's own pixel; the
///   host writes where the buffer sits in the frame into slots 0 and 1.
inline RGB grain(Halide::ImageParam &configuration, RGB display, Halide::Expr x, Halide::Expr y) {
    using Halide::Expr;
    Expr amount = slot(configuration, 5), size = slot(configuration, 6),
         roughness = slot(configuration, 7);
    Expr seed = Halide::cast<uint32_t>(slot(configuration, 8))
        | (Halide::cast<uint32_t>(slot(configuration, 9)) << 16);
    Expr fx = Halide::cast<float>(x) + slot(configuration, 0) + 0.5f;
    Expr fy = Halide::cast<float>(y) + slot(configuration, 1) + 0.5f;
    Expr short_edge = Halide::min(configuration(FOTUFILM_CONFIG_FRAME_WIDTH),
                                  configuration(FOTUFILM_CONFIG_FRAME_HEIGHT));
    Expr cell = Halide::max(short_edge * (1.0f / 4000.0f) * (0.5f + 2.0f * size), 0.25f);
    Expr coarse = detail::value_noise(fx / cell, fy / cell, seed, 0);
    Expr fine = detail::value_noise(fx * 2.0f / cell, fy * 2.0f / cell, seed, 1);
    Expr mixed = (1.0f - roughness) * coarse + roughness * fine;
    Expr norm = Halide::sqrt((1.0f - roughness) * (1.0f - roughness) + roughness * roughness);
    Expr noise = mixed / Halide::max(norm, 1.0e-3f);
    constexpr float kR = 0.2290f, kG = 0.6917f, kB = 0.0793f;  // P3 luminance
    Expr level = Halide::sqrt(Halide::clamp(kR * display.r + kG * display.g + kB * display.b,
                                            0.0f, 1.0f));
    Expr weight = 0.25f + 3.0f * level * (1.0f - level);
    Expr factor = 1.0f + amount * 0.5f * noise * weight;
    Expr off = amount == 0.0f;
    return {Halide::select(off, display.r, display.r * factor),
            Halide::select(off, display.g, display.g * factor),
            Halide::select(off, display.b, display.b * factor)};
}

} // namespace fotufilm::immich
