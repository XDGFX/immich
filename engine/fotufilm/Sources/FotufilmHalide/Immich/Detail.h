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

struct DetailGraph {
    Halide::ImageParam input{Halide::Float(32), 3, "immich_detail_input"};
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
    Halide::Func output{"immich_detail"};

    DetailGraph() {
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
        for (auto &value : values) list.push_back(value);
        for (BlurParams *blur : blurs()) {
            list.push_back(blur->sigma);
            list.push_back(blur->radius);
        }
        for (GridParams *grid : grids()) {
            list.push_back(grid->grid);
            list.push_back(grid->stride);
        }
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

    void build() {
        using Halide::Expr;
        using Halide::Func;
        using Halide::Var;
        Var x("x"), y("y"), c("c");
        input.dim(0).set_stride(4);
        input.dim(2).set_min(0).set_extent(4).set_stride(1);
        for (GridParams *grid : grids()) grid->grid.dim(2).set_min(0);
        Expr width = input.dim(0).extent(), height = input.dim(1).extent();
        Expr fx = x + origin_x, fy = y + origin_y;
        auto v = [&](DetailField field) { return Expr(values[field]); };
        constexpr float kR = 0.2627f, kG = 0.6780f, kB = 0.0593f;
        auto luma = [&](Expr r, Expr g, Expr b) { return kR * r + kG * g + kB * b; };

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
        // share of what was smoothed.
        Expr ell = log2_of(scene(x, y, 3));
        Func level("immich_detail_level");
        level(x, y, c) = Halide::select(c == 0, ell, ell * ell);
        Func level_mean = gaussian(level, luminance, 2, "level_mean", width, height);
        Expr noise = 0.35f * v(kNoiseLuminance);
        Expr epsilon = Halide::max(noise * noise * (1.25f - v(kNoiseLuminanceDetail)), 1.0e-8f);
        Expr mean = level_mean(x, y, 0);
        Expr variance = Halide::max(level_mean(x, y, 1) - mean * mean, 0.0f);
        Expr a = variance / (variance + epsilon);
        Func coefficients("immich_detail_guide");
        coefficients(x, y, c) = Halide::select(c == 0, a, mean - a * mean);
        Func guide_mean = gaussian(coefficients, luminance, 2, "guide_mean", width, height);
        Expr guided = guide_mean(x, y, 0) * ell + guide_mean(x, y, 1);
        Expr smoothed = guided + 0.5f * v(kNoiseLuminanceContrast) * (ell - guided);
        Expr on_luminance = v(kNoiseLuminance) > 0.0f;
        Expr denoised_level = Halide::select(on_luminance, smoothed, ell);
        Expr luminance_gain = Halide::select(on_luminance, exp2_of(smoothed - ell), 1.0f);

        // The denoised scene, its log2 luminance as a fourth channel.
        Func denoised("immich_detail_denoised");
        denoised(x, y, c) = Halide::select(c < 3, chroma * luminance_gain, denoised_level);
        pointwise(denoised, x, y, c, 4);
        Expr dr = denoised(x, y, 0), dg = denoised(x, y, 1), db = denoised(x, y, 2);
        Expr level_now = denoised(x, y, 3);

        // Dehaze, in linear light: the haze judged from the darkest channel's local average against
        // the local average luminance (the dehaze grid, about 3% of the frame). Removing it takes
        // that dark floor away and stretches what is left; adding it mixes toward the local average.
        Expr amount = v(kDehaze);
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
        Expr texture_step = v(kTexture) * soft(fine(x, y, 0) - coarse(x, y, 0), 0.5f);
        Expr broad = log2_of(grid_at(clarity, 0, fx, fy));
        Expr clarity_step = v(kClarity) * 0.7f * soft(level_now - broad, 1.0f);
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
        Expr sharpen_step = v(kSharpenAmount) * mask * (detail * soft(high, 1.0f) + (1.0f - detail) * soft(high, 0.15f));
        Expr stops = Halide::select(v(kTexture) != 0.0f, texture_step, 0.0f)
            + Halide::select(v(kClarity) != 0.0f, clarity_step, 0.0f)
            + Halide::select(v(kSharpenAmount) > 0.0f, sharpen_step, 0.0f);
        Expr any = v(kTexture) != 0.0f || v(kClarity) != 0.0f || v(kSharpenAmount) > 0.0f;
        Expr gain = Halide::select(any, exp2_of(stops), 1.0f);
        Expr shaped = Halide::select(c == 0, dehazed(dr), c == 1, dehazed(dg), dehazed(db)) * gain;

        // The Effects panel's halation: the scene's light spread by the halation grid's blur, less
        // the light itself (so a flat field is untouched), returned at the amount: the red channel
        // fully, green at 5% and blue at 1% of it unless `colour` keeps the light's own.
        Expr light = input(x, y, Halide::min(c, 2));
        Expr kept = v(kHalationColour);
        Expr weight = Halide::select(c == 0, 1.0f, c == 1, 0.05f + 0.95f * kept, 0.01f + 0.99f * kept);
        Expr halo = v(kHalationAmount) * weight * (grid_at(halation, Halide::min(c, 2), fx, fy) - light);
        Expr developed = shaped + Halide::select(v(kHalationAmount) > 0.0f, halo, 0.0f);
        output(x, y, c) = Halide::select(c < 3, developed, input(x, y, 3));
        output.output_buffer().dim(0).set_stride(4);
        output.output_buffer().dim(2).set_min(0).set_extent(4).set_stride(1);
        output.bound(c, 0, 4).reorder(c, x, y).unroll(c)
            .vectorize(x, 8, Halide::TailStrategy::GuardWithIf)
            .parallel(y, 8, Halide::TailStrategy::GuardWithIf);
    }
};

/// Binds a plan and its grids for one buffer at (`x`, `y`) of the frame. `empty` stands in for a
/// grid a plan does not use (one cell of zeros, three channels).
template <typename Buffer>
inline void bind_detail(DetailGraph &graph, const DetailPlan &plan, DetailGrids &grids, int32_t x,
                        int32_t y, Buffer &empty) {
    graph.origin_x.set(x);
    graph.origin_y.set(y);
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
