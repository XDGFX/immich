// Immich fork: not part of Fotufilm. The scene pass: our stages that read neighbouring pixels, run
// by each host on the scene (scene-linear Rec. 2020, before any of Fotufilm's edits) before it
// reaches Fotufilm's kernels. This graph is compiled by the Linux host's JIT (DetailHost.cpp) and
// ahead of time for the browser (engine/scripts/wasm/generate_detail.cpp), so both run the same
// arithmetic; Fotufilm's kernels do not include it. Its large blurs are grids made once over the
// whole frame (DetailPlan.h DetailGrids), read here bilinearly.
//
// In order: colour then luminance noise reduction; then, on the denoised scene, dehaze in linear
// light and texture, clarity and sharpening as one gain on luminance (log2 luminance, so a pixel's
// colour ratios are kept and the result scales with the light); then the Effects panel's halation.
// A stage is skipped, its blurs never computed, while its amount is zero.
//
// The buffer is a rectangle of the frame (`origin_x`, `origin_y` say where): the fine blurs treat
// its edges as the frame's, so its interior is exact beyond the plan's reach from an edge that is
// not the frame's (DetailPlan.h).
#pragma once

#include "DetailPlan.h"

#include <Halide.h>
#include <string>
#include <vector>

namespace fotufilm::immich {

/// The whole pass, or one half of it: the denoised scene alone (its RGB and log2 luminance), or the
/// rest of the pass from a denoised scene given (`denoised`), so a change that leaves noise reduction
/// alone need not denoise again. Each half computes what the whole pass does, so they agree bit for bit.
enum class DetailSplit { whole, denoise, from_denoised };

struct DetailGraph {
    Halide::ImageParam input{Halide::Float(32), 3, "immich_detail_input"};
    /// The denoised scene of the same rectangle (from_denoised only), four channels interleaved.
    Halide::ImageParam denoised_input{Halide::Float(32), 3, "immich_detail_denoised"};
    DetailSplit split = DetailSplit::whole;
    Halide::Param<int32_t> origin_x{"immich_detail_origin_x"}, origin_y{"immich_detail_origin_y"};
    std::vector<Halide::Param<float>> values;
    struct BlurParams {
        Halide::Param<float> sigma;
        Halide::Param<int32_t> radius;
        explicit BlurParams(const std::string &name)
            : sigma("immich_detail_" + name + "_sigma"), radius("immich_detail_" + name + "_radius") {}
    };
    BlurParams luminance{"luminance"}, colour{"colour"}, texture_fine{"texture_fine"},
        texture_coarse{"texture_coarse"}, sharpen{"sharpen"};
    struct GridParams {
        Halide::ImageParam grid;
        Halide::Param<int32_t> stride;
        GridParams(const std::string &name)
            : grid(Halide::Float(32), 3, "immich_detail_" + name + "_grid"),
              stride("immich_detail_" + name + "_stride") {}
    };
    GridParams clarity{"clarity"}, dehaze{"dehaze"}, halation{"halation"};
    /// The masks (Masks.h): each one's weight at the buffer's pixels (x, y, mask), and what each
    /// applies at weight 1 (LocalField, mask).
    Halide::ImageParam local_weights{Halide::Float(32), 3, "immich_detail_local_weights"};
    Halide::ImageParam local_values{Halide::Float(32), 2, "immich_detail_local_values"};
    /// The global exposure's gain, which the local tone stages key by.
    Halide::Param<float> exposure_gain{"immich_detail_exposure_gain"};
    /// Which stages run (DetailPlan's switches).
    Halide::Param<bool> on_noise{"immich_detail_on_noise"}, on_texture{"immich_detail_on_texture"},
        on_clarity{"immich_detail_on_clarity"}, on_dehaze{"immich_detail_on_dehaze"},
        on_sharpen{"immich_detail_on_sharpen"}, on_local{"immich_detail_on_local"};
    Halide::Func output{"immich_detail"};

    explicit DetailGraph(DetailSplit part = DetailSplit::whole) : split(part) {
        for (int i = 0; i < kDetailFieldCount; ++i)
            values.emplace_back("immich_detail_value_" + std::to_string(i));
        build();
    }

    std::vector<BlurParams *> blurs() {
        return {&luminance, &colour, &texture_fine, &texture_coarse, &sharpen};
    }
    std::vector<GridParams *> grids() { return {&clarity, &dehaze, &halation}; }

    /// Every argument, in the order the browser's function takes them before its output.
    std::vector<Halide::Argument> arguments() {
        std::vector<Halide::Argument> list{input, origin_x, origin_y};
        if (split == DetailSplit::from_denoised) list.insert(list.begin() + 1, denoised_input);
        for (auto &value : values) list.push_back(value);
        for (BlurParams *blur : blurs()) {
            list.push_back(blur->sigma);
            list.push_back(blur->radius);
        }
        for (GridParams *grid : grids()) {
            list.push_back(grid->grid);
            list.push_back(grid->stride);
        }
        for (Halide::Argument argument : std::vector<Halide::Argument>{
                 local_weights, local_values, exposure_gain, on_noise, on_texture, on_clarity, on_dehaze,
                 on_sharpen, on_local})
            list.push_back(argument);
        return list;
    }

private:
    static Halide::Expr log2_of(Halide::Expr v) {
        return Halide::fast_log(Halide::max(v, 1.0e-7f)) * 1.44269504f;
    }
    static Halide::Expr exp2_of(Halide::Expr v) { return Halide::fast_exp(v * 0.69314718f); }
    /// `limit` × tanh(z / limit), by a Padé form: z near 0, never past ±limit.
    static Halide::Expr soft(Halide::Expr z, float limit) {
        Halide::Expr c = Halide::clamp(z / limit, -3.0f, 3.0f);
        return limit * c * (27.0f + c * c) / (27.0f + 9.0f * c * c);
    }
    static Halide::Expr smoothstep(Halide::Expr t) {
        Halide::Expr s = Halide::clamp(t, 0.0f, 1.0f);
        return s * s * (3.0f - 2.0f * s);
    }
    /// sin and cos by their Taylor series (as Stages.h's), exact to float within ±π/4.
    static Halide::Expr series_sin(Halide::Expr a) {
        Halide::Expr a2 = a * a;
        return a * (1.0f - a2 / 6.0f * (1.0f - a2 / 20.0f * (1.0f - a2 / 42.0f * (1.0f - a2 / 72.0f))));
    }
    static Halide::Expr series_cos(Halide::Expr a) {
        Halide::Expr a2 = a * a;
        return 1.0f - a2 / 2.0f * (1.0f - a2 / 12.0f * (1.0f - a2 / 30.0f * (1.0f - a2 / 56.0f)));
    }

    /// Σ over the masks of weight × the field's value: the local amount at a pixel of the buffer.
    Halide::Expr local(int field, Halide::Expr x, Halide::Expr y) {
        Halide::RDom m(0, local_weights.dim(2).extent(), "immich_detail_mask_" + std::to_string(field));
        Halide::Expr weight = local_weights(Halide::clamp(x, 0, local_weights.dim(0).extent() - 1),
                                            Halide::clamp(y, 0, local_weights.dim(1).extent() - 1), m);
        return Halide::sum(weight * local_values(field, m));
    }

    static void pointwise(Halide::Func f, Halide::Var x, Halide::Var y, Halide::Var c, int channels) {
        f.compute_root().bound(c, 0, channels).reorder(c, x, y).unroll(c)
            .vectorize(x, 8, Halide::TailStrategy::GuardWithIf)
            .parallel(y, 8, Halide::TailStrategy::GuardWithIf);
    }

    /// A separable Gaussian of `channels` planes over the buffer, weights by Halide's polynomial
    /// exp (the same on every target), renormalised where taps fall off the buffer.
    Halide::Func gaussian(Halide::Func source, BlurParams &blur, int channels, const std::string &name,
                          Halide::Expr width, Halide::Expr height) {
        using Halide::Expr;
        using Halide::Func;
        Halide::Var x("x"), y("y"), c("c"), k("k");
        Func kernel("immich_detail_" + name + "_kernel");
        Expr sigma = blur.sigma;
        kernel(k) = Halide::fast_exp(-Halide::cast<float>(k * k) / (2.0f * sigma * sigma));
        kernel.compute_root();
        Halide::RDom taps(-Expr(blur.radius), 2 * blur.radius + 1, "immich_detail_" + name + "_taps");
        Func clamped("immich_detail_" + name + "_clamped");
        clamped(x, y, c) = source(Halide::clamp(x, 0, width - 1), Halide::clamp(y, 0, height - 1), c);
        Func across("immich_detail_" + name + "_across");
        Expr inside_x = x + taps.x >= 0 && x + taps.x < width;
        across(x, y, c) = Halide::sum(Halide::select(inside_x, kernel(taps.x) * clamped(x + taps.x, y, c), 0.0f))
            / Halide::sum(Halide::select(inside_x, kernel(taps.x), 0.0f));
        pointwise(across, x, y, c, channels);
        Func down("immich_detail_" + name);
        Expr inside_y = y + taps.x >= 0 && y + taps.x < height;
        down(x, y, c) = Halide::sum(Halide::select(inside_y, kernel(taps.x) * across(x, Halide::clamp(y + taps.x, 0, height - 1), c), 0.0f))
            / Halide::sum(Halide::select(inside_y, kernel(taps.x), 0.0f));
        pointwise(down, x, y, c, channels);
        return down;
    }

    /// A grid's blurred value at this pixel of the frame, bilinear between cell centres, held at
    /// the grid's edges.
    Halide::Expr grid_at(GridParams &grid, Halide::Expr channel, Halide::Expr fx, Halide::Expr fy) {
        using Halide::Expr;
        Expr stride = Halide::cast<float>(grid.stride);
        Expr sx = (Halide::cast<float>(fx) + 0.5f) / stride - 0.5f;
        Expr sy = (Halide::cast<float>(fy) + 0.5f) / stride - 0.5f;
        Expr x0 = Halide::cast<int32_t>(Halide::floor(sx)), y0 = Halide::cast<int32_t>(Halide::floor(sy));
        Expr tx = sx - Halide::floor(sx), ty = sy - Halide::floor(sy);
        Expr w = grid.grid.dim(0).extent(), h = grid.grid.dim(1).extent();
        auto at = [&](Expr gx, Expr gy) {
            return grid.grid(Halide::clamp(gx, 0, w - 1), Halide::clamp(gy, 0, h - 1), channel);
        };
        Expr top = at(x0, y0) + tx * (at(x0 + 1, y0) - at(x0, y0));
        Expr bottom = at(x0, y0 + 1) + tx * (at(x0 + 1, y0 + 1) - at(x0, y0 + 1));
        return top + ty * (bottom - top);
    }

    /// RGBA interleaved, eight pixels a vector, rows in parallel; the split's outer pixel loop.
    Halide::Var schedule_output(Halide::Var x, Halide::Var y, Halide::Var c) {
        output.output_buffer().dim(0).set_stride(4);
        output.output_buffer().dim(2).set_min(0).set_extent(4).set_stride(1);
        Halide::Var xo("xo"), xi("xi");
        output.bound(c, 0, 4).split(x, xo, xi, 8, Halide::TailStrategy::GuardWithIf).reorder(c, xi, xo, y).unroll(c)
            .vectorize(xi).parallel(y, 8, Halide::TailStrategy::GuardWithIf);
        return xo;
    }

    void build() {
        using Halide::Expr;
        using Halide::Func;
        using Halide::Var;
        Var x("x"), y("y"), c("c");
        input.dim(0).set_stride(4);
        input.dim(2).set_min(0).set_extent(4).set_stride(1);
        for (GridParams *grid : grids()) grid->grid.dim(2).set_min(0);
        for (int d = 0; d < 3; ++d) local_weights.dim(d).set_min(0);
        local_values.dim(0).set_min(0);
        local_values.dim(1).set_min(0);
        Expr width = input.dim(0).extent(), height = input.dim(1).extent();
        Expr fx = x + origin_x, fy = y + origin_y;
        auto v = [&](DetailField field) { return Expr(values[field]); };
        constexpr float kR = 0.2627f, kG = 0.6780f, kB = 0.0593f;
        auto luma = [&](Expr r, Expr g, Expr b) { return kR * r + kG * g + kB * b; };

        // The denoised scene, its log2 luminance as a fourth channel: given, or made here.
        Func denoised("immich_detail_denoised");
        if (split == DetailSplit::from_denoised) {
            denoised_input.dim(0).set_stride(4);
            denoised_input.dim(2).set_min(0).set_extent(4).set_stride(1);
            denoised(x, y, c) = denoised_input(x, y, c);
        } else {
        // Colour noise: each channel's ratio to luminance averaged around the pixel, weighted by
        // luminance (a ratio of blurs), mixed in by the amount; luminance itself is unchanged.
        Func scene("immich_detail_scene");
        scene(x, y, c) = Halide::select(c < 3, input(x, y, Halide::min(c, 2)),
                                        luma(input(x, y, 0), input(x, y, 1), input(x, y, 2)));
        Func colour_blur = gaussian(scene, colour, 4, "colour", width, height);
        Expr mix = Halide::min(1.0f, 2.0f * v(kNoiseColour)) * (1.0f - 0.5f * v(kNoiseColourDetail));
        Expr ratio = colour_blur(x, y, c) / Halide::max(colour_blur(x, y, 3), 1.0e-12f);
        Expr chroma = Halide::select(v(kNoiseColour) > 0.0f,
                                     scene(x, y, c) + mix * (ratio * scene(x, y, 3) - scene(x, y, c)),
                                     scene(x, y, c));

        // Luminance noise: a guided filter on log2 luminance, guided by itself. What counts as
        // noise is (0.35 stops × amount)², less the more detail is kept; contrast gives back a
        // share of what was smoothed. The amount is the pixel's own, with the masks'.
        Expr ell = log2_of(scene(x, y, 3));
        Func level("immich_detail_level");
        level(x, y, c) = Halide::select(c == 0, ell, ell * ell);
        Func level_mean = gaussian(level, luminance, 2, "level_mean", width, height);
        Func noise_amount("immich_detail_noise_amount");
        noise_amount(x, y) = Halide::clamp(v(kNoiseLuminance) + local(kLocalNoise, x, y), 0.0f, 1.0f);
        noise_amount.compute_root().vectorize(x, 8, Halide::TailStrategy::GuardWithIf)
            .parallel(y, 8, Halide::TailStrategy::GuardWithIf);
        Expr noise = 0.35f * noise_amount(x, y);
        Expr epsilon = Halide::max(noise * noise * (1.25f - v(kNoiseLuminanceDetail)), 1.0e-8f);
        Expr mean = level_mean(x, y, 0);
        Expr variance = Halide::max(level_mean(x, y, 1) - mean * mean, 0.0f);
        Expr a = variance / (variance + epsilon);
        Func coefficients("immich_detail_guide");
        coefficients(x, y, c) = Halide::select(c == 0, a, mean - a * mean);
        Func guide_mean = gaussian(coefficients, luminance, 2, "guide_mean", width, height);
        Expr guided = guide_mean(x, y, 0) * ell + guide_mean(x, y, 1);
        Expr smoothed = guided + 0.5f * v(kNoiseLuminanceContrast) * (ell - guided);
        Expr on_luminance = on_noise && noise_amount(x, y) > 0.0f;
        Expr denoised_level = Halide::select(on_luminance, smoothed, ell);
        Expr luminance_gain = Halide::select(on_luminance, exp2_of(smoothed - ell), 1.0f);

        denoised(x, y, c) = Halide::select(c < 3, chroma * luminance_gain, denoised_level);
        pointwise(denoised, x, y, c, 4);
        }
        if (split == DetailSplit::denoise) {
            output(x, y, c) = denoised(x, y, c);
            schedule_output(x, y, c);
            return;
        }
        Expr dr = denoised(x, y, 0), dg = denoised(x, y, 1), db = denoised(x, y, 2);
        Expr level_now = denoised(x, y, 3);

        // Dehaze, in linear light: the haze judged from the darkest channel's local average against
        // the local average luminance (the dehaze grid, about 3% of the frame). Removing it takes
        // that dark floor away and stretches what is left; adding it mixes toward the local average.
        Expr amount = Halide::select(on_dehaze, Halide::clamp(v(kDehaze) + local(kLocalDehaze, x, y), -1.0f, 1.0f), 0.0f);
        Expr dark = grid_at(dehaze, 0, fx, fy), bright = Halide::max(grid_at(dehaze, 1, fx, fy), 1.0e-12f);
        Expr share = Halide::clamp(dark / bright, 0.0f, 1.0f);
        auto dehazed = [&](Expr value) {
            Expr cleared = (value - 0.9f * amount * dark) / Halide::max(1.0f - 0.9f * amount * share, 0.1f);
            Expr kept = Halide::select(value >= 0.0f, Halide::max(cleared, 0.0f), value);
            Expr veiled = value + 0.6f * (-amount) * (bright - value);
            return Halide::select(amount == 0.0f, value, amount > 0.0f, kept, veiled);
        };

        // Texture, clarity and sharpening, as stops of luminance.
        Func level_only("immich_detail_level_only");
        level_only(x, y, c) = level_now;
        Func fine = gaussian(level_only, texture_fine, 1, "texture_fine", width, height);
        Func coarse = gaussian(level_only, texture_coarse, 1, "texture_coarse", width, height);
        // Each amount is the pixel's own: the global value and the masks', held to its range.
        Expr texture_amount = Halide::clamp(v(kTexture) + local(kLocalTexture, x, y), -2.0f, 2.0f);
        Expr clarity_amount = Halide::clamp(v(kClarity) + local(kLocalClarity, x, y), -2.0f, 2.0f);
        Expr sharpen_amount = Halide::clamp(v(kSharpenAmount) + local(kLocalSharpness, x, y), -1.0f, 2.5f);
        Expr texture_step = texture_amount * soft(fine(x, y, 0) - coarse(x, y, 0), 0.5f);
        Expr broad = log2_of(grid_at(clarity, 0, fx, fy));
        Expr clarity_step = clarity_amount * 0.7f * soft(level_now - broad, 1.0f);
        Func blurred = gaussian(level_only, sharpen, 1, "sharpen", width, height);
        Expr high = level_now - blurred(x, y, 0);
        // Masking: sharpen only where the blurred luminance's slope (stops a pixel, × sigma) passes a
        // threshold that rises with the masking value.
        auto at = [&](Expr px, Expr py) {
            return blurred(Halide::clamp(px, 0, width - 1), Halide::clamp(py, 0, height - 1), 0);
        };
        Expr gx = (at(x + 1, y) - at(x - 1, y)) * 0.5f, gy = (at(x, y + 1) - at(x, y - 1)) * 0.5f;
        Expr slope = Halide::sqrt(gx * gx + gy * gy) * Halide::max(Expr(sharpen.sigma), 1.0f);
        Expr threshold = 0.3f * v(kSharpenMasking);
        Expr mask = Halide::select(v(kSharpenMasking) > 0.0f,
                                   smoothstep((slope - threshold) / Halide::max(threshold, 1.0e-3f)), 1.0f);
        // Both high-passes soft-limited (the raw one at a stop), so a pixel beside clipped black,
        // whose log2 luminance is at the floor, moves by at most a stop × the amount.
        Expr detail = v(kSharpenDetail);
        // Below zero (a mask's negative sharpness) the high-pass is taken away: a softening.
        Expr sharpen_step = sharpen_amount * mask * (detail * soft(high, 1.0f) + (1.0f - detail) * soft(high, 0.15f));
        Expr stops = Halide::select(on_texture, texture_step, 0.0f)
            + Halide::select(on_clarity, clarity_step, 0.0f)
            + Halide::select(on_sharpen, sharpen_step, 0.0f);
        Expr gain = Halide::select(stops == 0.0f, 1.0f, exp2_of(stops));
        Expr shaped = Halide::select(c == 0, dehazed(dr), c == 1, dehazed(dg), dehazed(db)) * gain;

        // The Effects panel's halation: the scene's light spread by the halation grid's blur, less
        // the light itself (so a flat field is untouched), returned at the amount: the red channel
        // fully, green at 5% and blue at 1% of it unless `colour` keeps the light's own.
        Expr light = input(x, y, Halide::min(c, 2));
        Expr kept = v(kHalationColour);
        Expr weight = Halide::select(c == 0, 1.0f, c == 1, 0.05f + 0.95f * kept, 0.01f + 0.99f * kept);
        Expr halo = v(kHalationAmount) * weight * (grid_at(halation, Halide::min(c, 2), fx, fy) - light);
        Func developed("immich_detail_developed");
        developed(x, y, c) = shaped + Halide::select(v(kHalationAmount) > 0.0f, halo, 0.0f);

        // The masks' light and colour (engine/request/README.md, "Version 5: masks"), in scene light
        // at the pass's end, by the global controls' formulas at the pixel's local amounts.
        Expr r0 = developed(x, y, 0), g0 = developed(x, y, 1), b0 = developed(x, y, 2);
        auto amount_of = [&](int field) { return local(field, x, y); };
        // White balance and exposure, one gain a channel.
        Expr exposure_stops = amount_of(kLocalExposure);
        Expr r1 = r0 * exp2_of(amount_of(kLocalWhiteBalanceRed) + exposure_stops);
        Expr g1 = g0 * exp2_of(amount_of(kLocalWhiteBalanceGreen) + exposure_stops);
        Expr b1 = b0 * exp2_of(amount_of(kLocalWhiteBalanceBlue) + exposure_stops);
        // Highlights and shadows (Fotufilm's creative_exposure: up to 3 stops, by a smoothstep over
        // the 6 stops either side of mid-grey as exposed), then contrast, whites and blacks
        // (Stages.h light_tone), keyed by the light after the first.
        Expr metered = luma(r1, g1, b1) * exposure_gain * (1.0f / 0.18f);
        Expr t = log2_of(Halide::max(metered, 1.0e-6f));
        Expr tone = 3.0f * (amount_of(kLocalHighlights) * smoothstep(t * (1.0f / 6.0f))
                            + amount_of(kLocalShadows) * smoothstep(-t * (1.0f / 6.0f)));
        Expr t2 = t + tone;
        Expr light_stops = tone + amount_of(kLocalContrast) * 2.0f * soft(t2 * 0.25f, 1.0f)
            + amount_of(kLocalWhites) * 1.5f * smoothstep((t2 - 1.0f) * (1.0f / 3.0f))
            + amount_of(kLocalBlacks) * 1.5f * smoothstep((-2.0f - t2) * (1.0f / 4.0f));
        Expr light_gain = exp2_of(light_stops);
        Expr r2 = r1 * light_gain, g2 = g1 * light_gain, b2 = b1 * light_gain;
        // Saturation: chroma about luminance.
        Expr y2 = luma(r2, g2, b2);
        Expr chroma_scale = Halide::max(0.0f, 1.0f + amount_of(kLocalSaturation));
        Expr r3 = y2 + chroma_scale * (r2 - y2), g3 = y2 + chroma_scale * (g2 - y2), b3 = y2 + chroma_scale * (b2 - y2);
        // Hue (Stages.h hsl's turn): about (1, 1, 1), luminance kept, chroma given up rather than
        // going below the lower of 0 and the colour's lowest channel. Quarter turns are taken out so
        // the series stay within ±π/4.
        Expr angle = Halide::clamp(amount_of(kLocalHue), -180.0f, 180.0f) * (3.14159265f / 180.0f);
        Expr quarters = Halide::round(angle * (2.0f / 3.14159265f));
        Expr rest = angle - quarters * (3.14159265f / 2.0f);
        Expr quarter = Halide::cast<int32_t>(quarters) % 4;  // Euclidean: 0–3
        Expr rc = series_cos(rest), rs = series_sin(rest);
        Expr cosine = Halide::select(quarter == 0, rc, quarter == 1, -rs, quarter == 2, -rc, rs);
        Expr sine = Halide::select(quarter == 0, rs, quarter == 1, rc, quarter == 2, -rs, -rc) * 0.57735027f;
        Expr centre = (r3 + g3 + b3) * (1.0f / 3.0f);
        Expr er = r3 - centre, eg = g3 - centre, eb = b3 - centre;
        Expr tr = centre + er * cosine + (eb - eg) * sine, tg = centre + eg * cosine + (er - eb) * sine,
             tb = centre + eb * cosine + (eg - er) * sine;
        Expr y3 = luma(r3, g3, b3);
        Expr lift = y3 - luma(tr, tg, tb);
        Expr lr = tr + lift, lg = tg + lift, lb = tb + lift;
        Expr kept_floor = Halide::min(0.0f, Halide::min(r3, Halide::min(g3, b3)));
        Expr lowest = Halide::min(lr, Halide::min(lg, lb));
        Expr fit = Halide::select(lowest < kept_floor,
                                  Halide::clamp((y3 - kept_floor) / Halide::max(y3 - lowest, 1.0e-20f), 0.0f, 1.0f), 1.0f);
        Expr turned_on = amount_of(kLocalHue) != 0.0f;
        Expr r4 = Halide::select(turned_on, y3 + (lr - y3) * fit, r3);
        Expr g4 = Halide::select(turned_on, y3 + (lg - y3) * fit, g3);
        Expr b4 = Halide::select(turned_on, y3 + (lb - y3) * fit, b3);
        // The colour swatch: each channel toward the colour's own ratio.
        Expr r5 = r4 * Halide::max(0.0f, 1.0f + amount_of(kLocalSwatchRed));
        Expr g5 = g4 * Halide::max(0.0f, 1.0f + amount_of(kLocalSwatchGreen));
        Expr b5 = b4 * Halide::max(0.0f, 1.0f + amount_of(kLocalSwatchBlue));
        // Untouched where no mask reaches, bit for bit.
        Halide::RDom m(0, local_weights.dim(2).extent(), "immich_detail_masks_reach");
        Expr reached = Halide::maximum(local_weights(Halide::clamp(x, 0, local_weights.dim(0).extent() - 1),
                                                     Halide::clamp(y, 0, local_weights.dim(1).extent() - 1), m)) > 0.0f;
        Expr local_on = on_local && reached;
        Func finished("immich_detail_finished");
        finished(x, y, c) = Halide::select(local_on, Halide::mux(c, {r5, g5, b5}), developed(x, y, c));

        output(x, y, c) = Halide::select(c < 3, finished(x, y, Halide::min(c, 2)), input(x, y, 3));
        Halide::Var xo = schedule_output(x, y, c);
        // Each pixel's three channels once, before the local stage reads all three.
        developed.compute_at(output, xo).bound(c, 0, 3).reorder(c, x, y).unroll(c)
            .vectorize(x, 8, Halide::TailStrategy::GuardWithIf);
    }
};

/// Binds a plan and its grids for one buffer at (`x`, `y`) of the frame. `empty` stands in for a
/// grid a plan does not use (one cell of zeros, three channels). `weights` (the buffer's pixels ×
/// masks) and `values` (LocalField × masks) are the masks', or a zero mask's with none.
template <typename Buffer>
inline void bind_detail(DetailGraph &graph, const DetailPlan &plan, DetailGrids &grids, int32_t x,
                        int32_t y, Buffer &empty, Buffer &weights, Buffer &values, float exposure_gain) {
    graph.origin_x.set(x);
    graph.origin_y.set(y);
    graph.local_weights.set(weights);
    graph.local_values.set(values);
    graph.exposure_gain.set(exposure_gain);
    graph.on_noise.set(plan.on_noise);
    graph.on_texture.set(plan.on_texture);
    graph.on_clarity.set(plan.on_clarity);
    graph.on_dehaze.set(plan.on_dehaze);
    graph.on_sharpen.set(plan.on_sharpen);
    graph.on_local.set(plan.on_local);
    for (int i = 0; i < kDetailFieldCount; ++i) graph.values[i].set(plan.values[i]);
    const DetailBlur *sizes[] = {&plan.luminance, &plan.colour, &plan.texture_fine, &plan.texture_coarse,
                                 &plan.sharpen};
    auto blurs = graph.blurs();
    for (size_t i = 0; i < blurs.size(); ++i) {
        blurs[i]->sigma.set(sizes[i]->sigma);
        blurs[i]->radius.set(sizes[i]->radius);
    }
    DetailGrid *made[] = {&grids.clarity, &grids.dehaze, &grids.halation};
    auto params = graph.grids();
    for (size_t i = 0; i < params.size(); ++i) {
        DetailGrid &grid = *made[i];
        if (grid.data.empty()) {
            params[i]->grid.set(empty);
            params[i]->stride.set(1);
        } else {
            params[i]->grid.set(Buffer(grid.data.data(), grid.size.width, grid.size.height, grid.channels));
            params[i]->stride.set(grid.size.stride);
        }
    }
}

} // namespace fotufilm::immich
