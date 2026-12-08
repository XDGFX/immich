// Immich fork: the browser's scene pass (engine/web/scene-pass-worker.js): the plan and grids in plain
// C++ (Immich/DetailPlan.h, as the Linux host makes them) around the ahead-of-time Halide function
// (engine/scripts/wasm/generate_detail.cpp). One plan at a time:
//   detail_plan(values, count, scale, width, height, masks, mask_length) -> reach, or -1 when the
//     pass has nothing to do (or the masks, engine/request/masks.mjs's doubles, are malformed)
//   detail_grids() -> the grids the plan needs the frame's rows for: 1 clarity, 2 dehaze, 4 halation
//   detail_rows(rgba, top, rows)    the frame's rows, in order, for the grids
//   detail_finish()                 blurs the grids
//   detail_keep(slot)               keeps the finished grids as `slot`, for a later plan of the same scene
//   detail_use(slot) -> 1 when the plan now reads the grids kept as `slot` (0: none, or another shape)
//   detail_drop(slot)               forgets them
//   detail_noise_reach() -> how far noise reduction reads around a pixel (0 when it is off)
//   detail_run(input, rx, ry, rw, rh, output) -> 0, or Halide's error
//   detail_denoise(input, rx, ry, rw, rh, output)    the denoised scene alone (RGB, log2 luminance)
//   detail_run_from(input, denoised, rx, ry, rw, rh, output)    the rest of the pass from it
//   geometry_run(input, ix, iy, iw, ih, output, ox, oy, ow, oh, values, count, table, samples)
//     the geometry stage: the frame's rectangle (ox, oy, ow, oh) from the photograph's (ix, iy, iw, ih)
// `input` and `output` are RGBA floats of the rectangle (rx, ry, rw, rh) of the frame.
#include "Immich/DetailPlan.h"
#include "immich_detail.h"
#include "immich_detail_denoise.h"
#include "immich_detail_from.h"
#include "immich_geometry.h"

#include <exception>
#include <map>
#include <memory>
#include <vector>

using fotufilm::immich::DetailGrid;
using fotufilm::immich::DetailGrids;
using fotufilm::immich::DetailPlan;

static_assert(fotufilm::immich::kDetailFieldCount == 16, "detail_run passes sixteen values");

namespace {

DetailPlan plan;
std::shared_ptr<DetailGrids> grids;
// Finished grids kept by the caller's slot: the scene pass keys them by the scene they were read from.
std::map<int32_t, std::shared_ptr<DetailGrids>> kept;
float empty[3] = {0, 0, 0};
// The plan's masks: what each applies, and their weights at the rectangle being run.
fotufilm::immich::MaskSet masks;
std::unique_ptr<fotufilm::immich::MaskRaster> raster;
std::vector<float> local_values, local_weights;

struct Shape {
    halide_dimension_t dims[3];
    halide_buffer_t buffer = {};
    Shape(float *data, int32_t width, int32_t height, int32_t channels, bool interleaved) {
        if (interleaved) {
            dims[0] = {0, width, channels, 0};
            dims[1] = {0, height, width * channels, 0};
            dims[2] = {0, channels, 1, 0};
        } else {
            dims[0] = {0, width, 1, 0};
            dims[1] = {0, height, width, 0};
            dims[2] = {0, channels, width * height, 0};
        }
        buffer.host = reinterpret_cast<uint8_t *>(data);
        buffer.type = halide_type_t(halide_type_float, 32);
        buffer.dimensions = 3;
        buffer.dim = dims;
    }
};

bool same_shape(const DetailGrid &a, const DetailGrid &b) {
    return a.size.width == b.size.width && a.size.height == b.size.height && a.channels == b.channels &&
           a.data.size() == b.data.size();
}

std::unique_ptr<Shape> grid_shape(DetailGrid &grid) {
    if (grid.data.empty()) return std::make_unique<Shape>(empty, 1, 1, 3, false);
    return std::make_unique<Shape>(grid.data.data(), grid.size.width, grid.size.height, grid.channels, false);
}

/// The plan, grids and masks bound for a rectangle: every argument of the pass's functions after
/// their input buffers, to `call`.
template <typename Call>
int32_t with_arguments(int32_t rx, int32_t ry, int32_t rw, int32_t rh, float *output, Call call) {
    Shape out(output, rw, rh, 4, true);
    auto clarity = grid_shape(grids->clarity), dehaze = grid_shape(grids->dehaze), halation = grid_shape(grids->halation);
    const int32_t count = int32_t(std::max<size_t>(1, masks.masks.size()));
    std::unique_ptr<Shape> weights;
    if (raster) {
        local_weights.resize(size_t(rw) * rh * count);
        raster->rasterise(rx, ry, rw, rh, local_weights.data());
        weights = std::make_unique<Shape>(local_weights.data(), rw, rh, count, false);
    } else {
        weights = std::make_unique<Shape>(empty, 1, 1, 1, false);
    }
    // LocalField × masks: one row of fields a mask.
    Shape values(local_values.data(), fotufilm::immich::kLocalFieldCount, count, 1, false);
    values.buffer.dimensions = 2;
    const float *v = plan.values;
    return call(rx, ry, v[0], v[1], v[2], v[3], v[4], v[5], v[6], v[7], v[8], v[9], v[10], v[11], v[12], v[13],
                v[14], v[15], plan.luminance.sigma, plan.luminance.radius, plan.colour.sigma, plan.colour.radius,
                plan.texture_fine.sigma, plan.texture_fine.radius, plan.texture_coarse.sigma,
                plan.texture_coarse.radius, plan.sharpen.sigma, plan.sharpen.radius, &clarity->buffer,
                grids->clarity.data.empty() ? 1 : plan.clarity.stride, &dehaze->buffer,
                grids->dehaze.data.empty() ? 1 : plan.dehaze.stride, &halation->buffer,
                grids->halation.data.empty() ? 1 : plan.halation.stride, &weights->buffer, &values.buffer,
                masks.exposure_gain, plan.on_noise, plan.on_texture, plan.on_clarity, plan.on_dehaze,
                plan.on_sharpen, plan.on_local, &out.buffer);
}

} // namespace

extern "C" {

int32_t detail_plan(const float *values, int32_t count, float scale, int32_t width, int32_t height,
                    const double *mask_blob, int32_t mask_length) {
    try {
        masks = fotufilm::immich::read_masks(mask_blob, mask_length);
    } catch (const std::exception &) {
        masks = {};
        return -1;
    }
    raster = masks.empty() ? nullptr : std::make_unique<fotufilm::immich::MaskRaster>(masks, width, height);
    local_values.assign(fotufilm::immich::kLocalFieldCount, 0.0f);
    if (!masks.empty()) {
        local_values.clear();
        for (const auto &mask : masks.masks)
            local_values.insert(local_values.end(), mask.values, mask.values + fotufilm::immich::kLocalFieldCount);
    }
    plan = fotufilm::immich::plan_detail(values, count, scale, width, height, &masks);
    grids = std::make_shared<DetailGrids>(plan);
    return plan.active ? plan.reach : -1;
}

int32_t detail_grids() {
    return (plan.clarity_on() ? 1 : 0) | (plan.dehaze_on() ? 2 : 0) | (plan.halation_on() ? 4 : 0);
}

void detail_rows(const float *rgba, int32_t top, int32_t rows) { grids->add_rows(rgba, top, rows); }

void detail_finish() { grids->finish(); }

void detail_keep(int32_t slot) { kept[slot] = grids; }

int32_t detail_use(int32_t slot) {
    const auto found = kept.find(slot);
    if (found == kept.end()) return 0;
    const DetailGrids &theirs = *found->second;
    if (!same_shape(theirs.clarity, grids->clarity) || !same_shape(theirs.dehaze, grids->dehaze) ||
        !same_shape(theirs.halation, grids->halation))
        return 0;
    grids = found->second;
    return 1;
}

void detail_drop(int32_t slot) { kept.erase(slot); }

int32_t detail_noise_reach() {
    return std::max(plan.noise_luminance() ? 2 * plan.luminance.radius : 0, plan.noise_colour() ? plan.colour.radius : 0);
}

int32_t detail_run(float *input, int32_t rx, int32_t ry, int32_t rw, int32_t rh, float *output) {
    Shape in(input, rw, rh, 4, true);
    return with_arguments(rx, ry, rw, rh, output, [&](auto &&...rest) { return immich_detail(&in.buffer, rest...); });
}

int32_t detail_denoise(float *input, int32_t rx, int32_t ry, int32_t rw, int32_t rh, float *output) {
    Shape in(input, rw, rh, 4, true);
    return with_arguments(rx, ry, rw, rh, output,
                          [&](auto &&...rest) { return immich_detail_denoise(&in.buffer, rest...); });
}

int32_t detail_run_from(float *input, float *denoised, int32_t rx, int32_t ry, int32_t rw, int32_t rh,
                        float *output) {
    Shape in(input, rw, rh, 4, true), scene(denoised, rw, rh, 4, true);
    return with_arguments(rx, ry, rw, rh, output,
                          [&](auto &&...rest) { return immich_detail_from(&in.buffer, &scene.buffer, rest...); });
}

int32_t geometry_run(float *input, int32_t ix, int32_t iy, int32_t iw, int32_t ih, float *output, int32_t ox,
                     int32_t oy, int32_t ow, int32_t oh, const float *values, int32_t count, float *table,
                     int32_t samples) {
    // Immich/Geometry.h kGeometryFieldCount (geometry.test.mjs ties GEOMETRY_FIELDS to that enum).
    constexpr int kGeometryFields = 18;
    float v[kGeometryFields] = {};
    for (int i = 0; i < kGeometryFields && i < count; ++i) v[i] = values[i];
    static float none[8] = {1, 1, 1, 1, 1, 1, 1, 1};
    Shape in(input, iw, ih, 4, true), out(output, ow, oh, 4, true);
    halide_dimension_t table_dims[2] = {{0, 4, 1, 0}, {0, samples >= 2 ? samples : 2, 4, 0}};
    halide_buffer_t radii = {};
    radii.host = reinterpret_cast<uint8_t *>(samples >= 2 ? table : none);
    radii.type = halide_type_t(halide_type_float, 32);
    radii.dimensions = 2;
    radii.dim = table_dims;
    return immich_geometry(&in.buffer, &radii, ox, oy, ix, iy, v[0], v[1], v[2], v[3], v[4], v[5], v[6], v[7], v[8],
                           v[9], v[10], v[11], v[12], v[13], v[14], v[15], v[16], v[17], &out.buffer);
}

}
