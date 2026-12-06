// Immich fork: not part of Fotufilm. The geometry stage on the Linux host: Geometry.h compiled once
// per process by Halide's JIT, run over the frame in bands (FotufilmImmichDetail.h).
#include "FotufilmImmichDetail.h"

#include <cstdio>

#if defined(FOTUFILM_HALIDE_ENABLED)

#include "Geometry.h"

#include <algorithm>
#include <exception>
#include <mutex>

namespace {

using fotufilm::immich::GeometryGraph;

constexpr int32_t kBandRows = 256;

struct Compiled {
    GeometryGraph graph;
    Halide::Pipeline pipeline{graph.output};
    Compiled() {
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

void report(char *error, size_t size, const char *what) {
    if (error && size) std::snprintf(error, size, "%s", what);
}

/// One run: the output rectangle (ox, oy, ow, oh) of the frame, `output` pointing at its first pixel.
void run(Compiled &c, const float *input, int32_t ix, int32_t iy, int32_t iw, int32_t ih, float *output,
         int32_t output_stride, int32_t ox, int32_t oy, int32_t ow, int32_t oh, const float *values,
         int32_t count, const float *table, int32_t samples) {
    halide_dimension_t in_shape[3] = {{0, iw, 4}, {0, ih, iw * 4}, {0, 4, 1}};
    Halide::Buffer<float> in(const_cast<float *>(input), 3, in_shape);
    static float none[8] = {1, 1, 1, 1, 1, 1, 1, 1};
    halide_dimension_t table_shape[2] = {{0, 4, 1}, {0, samples >= 2 ? samples : 2, 4}};
    Halide::Buffer<float> radii(const_cast<float *>(samples >= 2 ? table : none), 2, table_shape);
    halide_dimension_t out_shape[3] = {{0, ow, 4}, {0, oh, output_stride * 4}, {0, 4, 1}};
    Halide::Buffer<float> out(output, 3, out_shape);
    GeometryGraph &g = c.graph;
    g.input.set(in);
    g.table.set(radii);
    g.origin_x.set(ox);
    g.origin_y.set(oy);
    g.input_x.set(ix);
    g.input_y.set(iy);
    for (int i = 0; i < fotufilm::immich::kGeometryFieldCount; ++i)
        g.values[i].set(i < count ? values[i] : 0.0f);
    c.pipeline.realize(out);
}

} // namespace

extern "C" int32_t fotufilm_immich_geometry(const float *input, int32_t input_width, int32_t input_height,
                                            float *output, int32_t output_width, int32_t output_height,
                                            const float *values, int32_t count, const float *table,
                                            int32_t samples, char *error, size_t error_size) {
    try {
        std::lock_guard<std::mutex> guard(lock());
        Compiled &c = compiled();
        for (int32_t top = 0; top < output_height; top += kBandRows) {
            const int32_t rows = std::min(kBandRows, output_height - top);
            run(c, input, 0, 0, input_width, input_height, output + size_t(top) * output_width * 4, output_width, 0,
                top, output_width, rows, values, count, table, samples);
        }
        return 0;
    } catch (const Halide::Error &failure) {
        report(error, error_size, failure.what());
    } catch (const std::exception &failure) {
        report(error, error_size, failure.what());
    } catch (...) {
        report(error, error_size, "the geometry stage failed");
    }
    return -1;
}

extern "C" int32_t fotufilm_immich_geometry_rectangle(const float *input, int32_t input_x, int32_t input_y,
                                                      int32_t input_width, int32_t input_height, float *output,
                                                      int32_t origin_x, int32_t origin_y, int32_t output_width,
                                                      int32_t output_height, const float *values, int32_t count,
                                                      const float *table, int32_t samples, char *error,
                                                      size_t error_size) {
    try {
        std::lock_guard<std::mutex> guard(lock());
        run(compiled(), input, input_x, input_y, input_width, input_height, output, output_width, origin_x, origin_y,
            output_width, output_height, values, count, table, samples);
        return 0;
    } catch (const Halide::Error &failure) {
        report(error, error_size, failure.what());
    } catch (const std::exception &failure) {
        report(error, error_size, failure.what());
    } catch (...) {
        report(error, error_size, "the geometry stage failed");
    }
    return -1;
}

#else

extern "C" int32_t fotufilm_immich_geometry(const float *, int32_t, int32_t, float *, int32_t, int32_t,
                                            const float *, int32_t, const float *, int32_t, char *error,
                                            size_t size) {
    if (error && size) std::snprintf(error, size, "built without Halide");
    return -1;
}
extern "C" int32_t fotufilm_immich_geometry_rectangle(const float *, int32_t, int32_t, int32_t, int32_t, float *,
                                                      int32_t, int32_t, int32_t, int32_t, const float *, int32_t,
                                                      const float *, int32_t, char *error, size_t size) {
    if (error && size) std::snprintf(error, size, "built without Halide");
    return -1;
}

#endif
