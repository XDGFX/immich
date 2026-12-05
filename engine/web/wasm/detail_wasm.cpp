// Immich fork: the browser's scene pass (engine/web/scene-pass-worker.js): the plan and grids in plain
// C++ (Immich/DetailPlan.h, as the Linux host makes them) around the ahead-of-time Halide function
// (engine/scripts/wasm/generate_detail.cpp). One plan at a time:
//   detail_plan(values, count, scale, width, height) -> reach, or -1 when the pass has nothing to do
//   detail_rows(rgba, top, rows)    the frame's rows, in order, for the grids
//   detail_finish()                 blurs the grids
//   detail_run(input, rx, ry, rw, rh, output) -> 0, or Halide's error
// `input` and `output` are RGBA floats of the rectangle (rx, ry, rw, rh) of the frame.
#include "Immich/DetailPlan.h"
#include "immich_detail.h"

#include <memory>

using fotufilm::immich::DetailGrid;
using fotufilm::immich::DetailGrids;
using fotufilm::immich::DetailPlan;

static_assert(fotufilm::immich::kDetailFieldCount == 16, "detail_run passes sixteen values");

namespace {

DetailPlan plan;
std::unique_ptr<DetailGrids> grids;
float empty[3] = {0, 0, 0};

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

std::unique_ptr<Shape> grid_shape(DetailGrid &grid) {
    if (grid.data.empty()) return std::make_unique<Shape>(empty, 1, 1, 3, false);
    return std::make_unique<Shape>(grid.data.data(), grid.size.width, grid.size.height, grid.channels, false);
}

} // namespace

extern "C" {

int32_t detail_plan(const float *values, int32_t count, float scale, int32_t width, int32_t height) {
    plan = fotufilm::immich::plan_detail(values, count, scale, width, height);
    grids = std::make_unique<DetailGrids>(plan);
    return plan.active ? plan.reach : -1;
}

void detail_rows(const float *rgba, int32_t top, int32_t rows) { grids->add_rows(rgba, top, rows); }

void detail_finish() { grids->finish(); }

int32_t detail_run(float *input, int32_t rx, int32_t ry, int32_t rw, int32_t rh, float *output) {
    Shape in(input, rw, rh, 4, true), out(output, rw, rh, 4, true);
    auto clarity = grid_shape(grids->clarity), dehaze = grid_shape(grids->dehaze), halation = grid_shape(grids->halation);
    const float *v = plan.values;
    return immich_detail(&in.buffer, rx, ry, v[0], v[1], v[2], v[3], v[4], v[5], v[6], v[7], v[8], v[9], v[10], v[11],
                         v[12], v[13], v[14], v[15], plan.luminance.sigma, plan.luminance.radius, plan.colour.sigma,
                         plan.colour.radius, plan.texture_fine.sigma, plan.texture_fine.radius,
                         plan.texture_coarse.sigma, plan.texture_coarse.radius, plan.sharpen.sigma,
                         plan.sharpen.radius, &clarity->buffer, grids->clarity.data.empty() ? 1 : plan.clarity.stride,
                         &dehaze->buffer, grids->dehaze.data.empty() ? 1 : plan.dehaze.stride, &halation->buffer,
                         grids->halation.data.empty() ? 1 : plan.halation.stride, &out.buffer);
}

}
