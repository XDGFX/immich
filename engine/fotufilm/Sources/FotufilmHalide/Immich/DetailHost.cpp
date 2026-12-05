// Immich fork: not part of Fotufilm. The scene pass on the Linux host: Detail.h compiled once per
// process by Halide's JIT, run over a frame in tiles (FotufilmImmichDetail.h).
#include "FotufilmImmichDetail.h"

#include <cstdio>

#if defined(FOTUFILM_HALIDE_ENABLED)

#include "Detail.h"

#include <cstdio>
#include <exception>
#include <mutex>

namespace {

using fotufilm::immich::DetailGraph;
using fotufilm::immich::DetailGrids;
using fotufilm::immich::DetailPlan;

/// The interior of a tile; each is developed with the plan's reach around it.
constexpr int32_t kTileWidth = 1024, kTileHeight = 512;

struct Compiled {
    DetailGraph graph;
    Halide::Pipeline pipeline{graph.output};
    Halide::Buffer<float> empty{1, 1, 3};
    Compiled() {
        empty.fill(0.0f);
        pipeline.compile_jit(Halide::get_jit_target_from_environment().with_feature(Halide::Target::StrictFloat));
    }
};

std::mutex &lock() {
    static std::mutex mutex;
    return mutex;
}

Compiled &compiled() {
    static Compiled instance;
    return instance;
}

/// Develops the frame's rectangle (`ix`, `iy`, `iw`, `ih`) from the rectangle around it
/// (`rx`, `ry`, `rw`, `rh`): `input` points at the frame's (`rx`, `ry`) and `output` at its
/// (`ix`, `iy`), rows `input_stride` and `output_stride` pixels apart.
void run(Compiled &c, const DetailPlan &plan, DetailGrids &grids, const float *input, int32_t input_stride,
         int32_t rx, int32_t ry, int32_t rw, int32_t rh, float *output, int32_t output_stride, int32_t ix,
         int32_t iy, int32_t iw, int32_t ih) {
    halide_dimension_t in_shape[3] = {{0, rw, 4}, {0, rh, input_stride * 4}, {0, 4, 1}};
    Halide::Buffer<float> in(const_cast<float *>(input), 3, in_shape);
    halide_dimension_t out_shape[3] = {{ix - rx, iw, 4}, {iy - ry, ih, output_stride * 4}, {0, 4, 1}};
    Halide::Buffer<float> out(output, 3, out_shape);
    c.graph.input.set(in);
    fotufilm::immich::bind_detail(c.graph, plan, grids, rx, ry, c.empty);
    c.pipeline.realize(out);
}

void report(char *error, size_t size, const char *what) {
    if (error && size) std::snprintf(error, size, "%s", what);
}

} // namespace

extern "C" int32_t fotufilm_immich_detail_reach(const float *values, int32_t count, float scale,
                                                int32_t frame_width, int32_t frame_height) {
    const DetailPlan plan = fotufilm::immich::plan_detail(values, count, scale, frame_width, frame_height);
    return plan.active ? plan.reach : -1;
}

extern "C" int32_t fotufilm_immich_detail_frame(float *rgba, int32_t width, int32_t height, float scale,
                                                const float *values, int32_t count, char *error,
                                                size_t error_size) {
    return fotufilm_immich_detail_frame_tiles(rgba, width, height, scale, values, count, kTileWidth,
                                              kTileHeight, error, error_size);
}

extern "C" int32_t fotufilm_immich_detail_frame_tiles(float *rgba, int32_t width, int32_t height,
                                                      float scale, const float *values, int32_t count,
                                                      int32_t tile_width, int32_t tile_height, char *error,
                                                      size_t error_size) {
    try {
        const DetailPlan plan = fotufilm::immich::plan_detail(values, count, scale, width, height);
        if (!plan.active) return 0;
        std::lock_guard<std::mutex> guard(lock());
        Compiled &c = compiled();
        DetailGrids grids(plan);
        grids.add_rows(rgba, 0, height);
        grids.finish();
        // Bands of rows, each developed tile by tile into `held`, and a band's rows written back
        // only once no later band reads them: a band reads from `reach` rows above its top.
        const int32_t reach = plan.reach;
        std::vector<float> held;
        int32_t held_top = 0, held_rows = 0;
        auto write_back = [&](int32_t below) {
            const int32_t rows = std::min(held_rows, std::max(0, below - held_top));
            if (rows <= 0) return;
            std::copy_n(held.data(), size_t(rows) * width * 4, rgba + size_t(held_top) * width * 4);
            held.erase(held.begin(), held.begin() + size_t(rows) * width * 4);
            held_top += rows;
            held_rows -= rows;
        };
        for (int32_t top = 0; top < height; top += tile_height) {
            const int32_t rows = std::min(tile_height, height - top);
            const size_t start = held.size();
            held.resize(start + size_t(rows) * width * 4);
            if (held_rows == 0) held_top = top;
            const int32_t ry = std::max(0, top - reach), rh = std::min(height, top + rows + reach) - ry;
            for (int32_t left = 0; left < width; left += tile_width) {
                const int32_t columns = std::min(tile_width, width - left);
                const int32_t rx = std::max(0, left - reach), rw = std::min(width, left + columns + reach) - rx;
                // The band's first row is the frame's row `top`.
                run(c, plan, grids, rgba + (size_t(ry) * width + rx) * 4, width, rx, ry, rw, rh,
                    held.data() + start + size_t(left) * 4, width, left, top, columns, rows);
            }
            held_rows += rows;
            write_back(top + rows - reach);
        }
        write_back(height);
        return 0;
    } catch (const Halide::Error &failure) {
        report(error, error_size, failure.what());
    } catch (const std::exception &failure) {
        report(error, error_size, failure.what());
    } catch (...) {
        report(error, error_size, "the scene pass failed");
    }
    return -1;
}

extern "C" int32_t fotufilm_immich_detail_rectangle(const float *frame, const float *input, float *output,
                                                    int32_t width, int32_t height, int32_t origin_x,
                                                    int32_t origin_y, int32_t frame_width,
                                                    int32_t frame_height, float scale, const float *values,
                                                    int32_t count, char *error, size_t error_size) {
    try {
        const DetailPlan plan = fotufilm::immich::plan_detail(values, count, scale, frame_width, frame_height);
        if (!plan.active) {
            std::copy_n(input, size_t(width) * height * 4, output);
            return 0;
        }
        std::lock_guard<std::mutex> guard(lock());
        Compiled &c = compiled();
        DetailGrids grids(plan);
        grids.add_rows(frame, 0, frame_height);
        grids.finish();
        run(c, plan, grids, input, width, origin_x, origin_y, width, height, output, width, origin_x, origin_y,
            width, height);
        return 0;
    } catch (const Halide::Error &failure) {
        report(error, error_size, failure.what());
    } catch (const std::exception &failure) {
        report(error, error_size, failure.what());
    } catch (...) {
        report(error, error_size, "the scene pass failed");
    }
    return -1;
}

#else

extern "C" int32_t fotufilm_immich_detail_reach(const float *, int32_t, float, int32_t, int32_t) { return -1; }
extern "C" int32_t fotufilm_immich_detail_frame_tiles(float *, int32_t, int32_t, float, const float *,
                                                      int32_t, int32_t, int32_t, char *error, size_t size) {
    if (error && size) std::snprintf(error, size, "built without Halide");
    return -1;
}
extern "C" int32_t fotufilm_immich_detail_frame(float *, int32_t, int32_t, float, const float *, int32_t,
                                                char *error, size_t size) {
    if (error && size) std::snprintf(error, size, "built without Halide");
    return -1;
}
extern "C" int32_t fotufilm_immich_detail_rectangle(const float *, const float *, float *, int32_t, int32_t,
                                                    int32_t, int32_t, int32_t, int32_t, float, const float *,
                                                    int32_t, char *error, size_t size) {
    if (error && size) std::snprintf(error, size, "built without Halide");
    return -1;
}

#endif
