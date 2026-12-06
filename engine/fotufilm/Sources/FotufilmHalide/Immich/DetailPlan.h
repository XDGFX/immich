// Immich fork: not part of Fotufilm. The scene pass (Detail.h) in plain C++: what it is asked, the
// sizes it works at, and its large blurs (the grids). Shared by the Linux host, the browser's wasm
// adapter and the tests, so both hosts derive the same sizes and the same grids from the same
// numbers. No fused multiply-adds (each function says so; WebAssembly has none) and no call into
// the C library's maths but sqrt, which is exact, so the two agree to the bit.
#pragma once

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <vector>

#include "Masks.h"

namespace fotufilm::immich {

/// The request's values, in the order engine/request/immich-controls.mjs DETAIL_FIELDS gives them:
/// Lightroom's numbers over 100, except the sharpening radius (original pixels) and the
/// halation radius (micrometres of a 35 mm frame) and colour (0–1).
enum DetailField : int {
    kNoiseLuminance, kNoiseLuminanceDetail, kNoiseLuminanceContrast,
    kNoiseColour, kNoiseColourDetail, kNoiseColourSmoothness,
    kTexture, kClarity, kDehaze,
    kSharpenAmount, kSharpenRadius, kSharpenDetail, kSharpenMasking,
    kHalationAmount, kHalationRadius, kHalationColour,
    kDetailFieldCount
};

/// A Gaussian's sigma and its taps either side.
struct DetailBlur {
    float sigma = 0;
    int32_t radius = 0;
};

inline DetailBlur detail_blur(float sigma) {
    return {sigma, std::max(1, int32_t(std::ceil(3.0f * sigma)))};
}

/// e^x for x ≤ 0 in double, by halving and a series: no libm, so every host rounds alike.
inline double detail_exp(double x) {
#pragma clang fp contract(off)
    int halvings = 0;
    while (x < -0.5) {
        x *= 0.5;
        ++halvings;
    }
    double term = 1, sum = 1;
    for (int n = 1; n < 20; ++n) {
        term *= x / n;
        sum += term;
    }
    while (halvings-- > 0) sum *= sum;
    return sum;
}

/// A large blur run once over the whole frame on a coarser grid: the frame averaged over cells of
/// `stride` pixels (anchored at the frame's corner), blurred there, and read back bilinearly.
struct DetailGridSize {
    int32_t stride = 1, width = 1, height = 1;
    DetailBlur blur;  // on the grid
};

inline DetailGridSize detail_grid_size(float sigma, int frame_width, int frame_height) {
#pragma clang fp contract(off)
    const int32_t stride = sigma >= 8.0f ? 8 : sigma >= 4.0f ? 4 : sigma >= 2.0f ? 2 : 1;
    DetailGridSize size;
    size.stride = stride;
    size.width = (frame_width + stride - 1) / stride;
    size.height = (frame_height + stride - 1) / stride;
    const float grid_sigma = stride == 1 ? sigma
        : std::sqrt(std::max(sigma * sigma / float(stride * stride) - 0.25f, 0.0625f));
    size.blur = detail_blur(grid_sigma);
    return size;
}

struct DetailPlan {
    float values[kDetailFieldCount] = {};
    int32_t frame_width = 1, frame_height = 1;
    /// Fine blurs, in the developed buffer's pixels.
    DetailBlur luminance, colour, texture_fine, texture_coarse, sharpen;
    /// The grids: clarity (luminance), dehaze (darkest channel, luminance), halation (RGB).
    DetailGridSize clarity, dehaze, halation;
    /// How far an output pixel reads beyond itself in the buffer: a rectangle grown by this on every
    /// side (clipped to the frame) develops its interior exactly as the whole frame would.
    int32_t reach = 0;
    bool active = false;
    /// Which stages run: on by the global value or by any mask's local one.
    bool on_noise = false, on_texture = false, on_clarity = false, on_dehaze = false, on_sharpen = false;
    /// Whether the local stage runs: some mask applies light or colour.
    bool on_local = false;

    bool noise_luminance() const { return on_noise; }
    bool noise_colour() const { return values[kNoiseColour] > 0; }
    bool texture() const { return on_texture; }
    bool clarity_on() const { return on_clarity; }
    bool dehaze_on() const { return on_dehaze; }
    bool sharpen_on() const { return on_sharpen; }
    bool halation_on() const { return values[kHalationAmount] > 0; }
};

/// The halo's least spread, frame pixels: the sigma from which a grid takes every second pixel.
constexpr float kHalationLeastSigma = 2.0f;

/// The pass's sizes for a frame of `frame_width` × `frame_height` rendered at `scale` pixels per
/// pixel of the original. Fine detail (noise, texture, sharpening) is sized in the original's
/// pixels, so a preview shows it as the full-size render would look scaled down; clarity, dehaze and
/// halation are sized by the frame. `masks` (none when null) switch on the stages they apply.
inline DetailPlan plan_detail(const float *values, int count, float scale, int frame_width,
                              int frame_height, const MaskSet *masks = nullptr) {
#pragma clang fp contract(off)
    DetailPlan plan;
    for (int i = 0; i < kDetailFieldCount && i < count; ++i) plan.values[i] = values[i];
    plan.frame_width = std::max(1, frame_width);
    plan.frame_height = std::max(1, frame_height);
    const float *v = plan.values;
    auto local = [&](int field) { return masks && masks->uses(field); };
    plan.on_noise = v[kNoiseLuminance] > 0 || local(kLocalNoise);
    plan.on_texture = v[kTexture] != 0 || local(kLocalTexture);
    plan.on_clarity = v[kClarity] != 0 || local(kLocalClarity);
    plan.on_dehaze = v[kDehaze] != 0 || local(kLocalDehaze);
    plan.on_sharpen = v[kSharpenAmount] > 0 || local(kLocalSharpness);
    for (int field = kLocalExposure; field <= kLocalSwatchBlue; ++field) plan.on_local = plan.on_local || local(field);
    const float shortest = float(std::min(plan.frame_width, plan.frame_height));
    plan.luminance = detail_blur(std::max(0.5f, 1.5f * scale));
    plan.colour = detail_blur(
        std::max(0.5f, (1.0f + 4.0f * v[kNoiseColour] * (0.5f + v[kNoiseColourSmoothness])) * scale));
    plan.texture_fine = detail_blur(std::max(0.5f, 1.5f * scale));
    plan.texture_coarse = detail_blur(std::max(1.0f, 6.0f * scale));
    plan.sharpen = detail_blur(std::max(0.25f, v[kSharpenRadius] * scale));
    plan.clarity = detail_grid_size(std::max(1.0f, 0.008f * shortest), plan.frame_width, plan.frame_height);
    plan.dehaze = detail_grid_size(std::max(1.0f, 0.03f * shortest), plan.frame_width, plan.frame_height);
    // At least two pixels, so the halation grid is never at full resolution (three planes of a
    // 30-megapixel frame for a halo too small to see).
    plan.halation = detail_grid_size(std::max(kHalationLeastSigma, v[kHalationRadius] / 1000.0f * shortest / 24.0f),
                                     plan.frame_width, plan.frame_height);
    // The guided filter blurs twice; colour once. Texture and sharpening read the denoised scene.
    const int32_t noise = std::max(plan.noise_luminance() ? 2 * plan.luminance.radius : 0,
                                   plan.noise_colour() ? plan.colour.radius : 0);
    int32_t fine = 0;
    if (plan.texture()) fine = std::max(fine, plan.texture_coarse.radius);
    if (plan.sharpen_on()) fine = std::max(fine, plan.sharpen.radius + 1);  // its slope
    plan.reach = noise + fine;
    plan.active = plan.noise_luminance() || plan.noise_colour() || plan.texture() || plan.clarity_on()
        || plan.dehaze_on() || plan.sharpen_on() || plan.halation_on() || plan.on_local;
    return plan;
}

/// One grid: `channels` planes of width × height, plane by plane.
struct DetailGrid {
    DetailGridSize size;
    int32_t channels = 1;
    std::vector<float> data;
    std::vector<float> counts;

    void start(const DetailGridSize &grid_size, int32_t channel_count) {
        size = grid_size;
        channels = channel_count;
        data.assign(size_t(size.width) * size.height * channels, 0.0f);
        counts.assign(size_t(size.width) * size.height, 0.0f);
    }
    float *plane(int c) { return data.data() + size_t(c) * size.width * size.height; }
};

/// The three grids, filled from the frame's rows in order (any strips, so long as every row comes
/// once and in order) and then blurred. Rows are scene-linear Rec. 2020 RGBA.
class DetailGrids {
public:
    DetailGrid clarity, dehaze, halation;

    explicit DetailGrids(const DetailPlan &plan) : plan_(plan) {
        if (plan.clarity_on()) clarity.start(plan.clarity, 1);
        if (plan.dehaze_on()) dehaze.start(plan.dehaze, 2);
        if (plan.halation_on()) halation.start(plan.halation, 3);
    }

    /// Adds `rows` rows starting at frame row `top`, each `plan.frame_width` RGBA pixels.
    void add_rows(const float *rgba, int32_t top, int32_t rows) {
#pragma clang fp contract(off)
        for (int32_t row = 0; row < rows; ++row) {
            const float *pixel = rgba + size_t(row) * plan_.frame_width * 4;
            const int32_t y = top + row;
            for (int32_t x = 0; x < plan_.frame_width; ++x, pixel += 4) {
                const float r = pixel[0], g = pixel[1], b = pixel[2];
                const float luma = 0.2627f * r + 0.6780f * g + 0.0593f * b;
                if (!clarity.data.empty()) add(clarity, x, y, {luma});
                if (!dehaze.data.empty()) add(dehaze, x, y, {std::min(r, std::min(g, b)), luma});
                if (!halation.data.empty()) add(halation, x, y, {r, g, b});
            }
        }
    }

    /// Averages each cell and blurs every grid.
    void finish() {
#pragma clang fp contract(off)
        for (DetailGrid *grid : {&clarity, &dehaze, &halation}) {
            if (grid->data.empty()) continue;
            const size_t cells = size_t(grid->size.width) * grid->size.height;
            for (int c = 0; c < grid->channels; ++c)
                for (size_t i = 0; i < cells; ++i)
                    grid->plane(c)[i] = grid->counts[i] > 0 ? grid->plane(c)[i] / grid->counts[i] : 0.0f;
            for (int c = 0; c < grid->channels; ++c) blur(*grid, c);
        }
    }

private:
    DetailPlan plan_;

    static void add(DetailGrid &grid, int32_t x, int32_t y, std::initializer_list<float> values) {
        const size_t cell = size_t(y / grid.size.stride) * grid.size.width + size_t(x / grid.size.stride);
        int c = 0;
        for (float value : values) grid.plane(c++)[cell] += value;
        grid.counts[cell] += 1.0f;
    }

    /// A separable Gaussian on one plane, its weights renormalised where taps fall off the grid.
    static void blur(DetailGrid &grid, int c) {
#pragma clang fp contract(off)
        const int32_t w = grid.size.width, h = grid.size.height, r = grid.size.blur.radius;
        const double sigma = grid.size.blur.sigma;
        std::vector<double> kernel(size_t(2 * r + 1));
        for (int k = -r; k <= r; ++k) kernel[size_t(k + r)] = detail_exp(-double(k * k) / (2 * sigma * sigma));
        float *plane = grid.plane(c);
        std::vector<float> across(size_t(w) * h);
        for (int32_t y = 0; y < h; ++y)
            for (int32_t x = 0; x < w; ++x) {
                double sum = 0, weight = 0;
                for (int k = std::max(-r, -x); k <= std::min(r, w - 1 - x); ++k) {
                    sum += kernel[size_t(k + r)] * plane[size_t(y) * w + x + k];
                    weight += kernel[size_t(k + r)];
                }
                across[size_t(y) * w + x] = float(sum / weight);
            }
        for (int32_t y = 0; y < h; ++y)
            for (int32_t x = 0; x < w; ++x) {
                double sum = 0, weight = 0;
                for (int k = std::max(-r, -y); k <= std::min(r, h - 1 - y); ++k) {
                    sum += kernel[size_t(k + r)] * across[size_t(y + k) * w + x];
                    weight += kernel[size_t(k + r)];
                }
                plane[size_t(y) * w + x] = float(sum / weight);
            }
    }
};

} // namespace fotufilm::immich
