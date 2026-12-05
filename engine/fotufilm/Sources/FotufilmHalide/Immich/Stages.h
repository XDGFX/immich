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

inline Halide::Expr slot(Halide::ImageParam &configuration, int index) {
    return configuration(FOTUFILM_CONFIG_IMMICH + index);
}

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

} // namespace detail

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
