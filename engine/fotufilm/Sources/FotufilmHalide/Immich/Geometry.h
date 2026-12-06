// Immich fork: not part of Fotufilm. The geometry stage (engine/request/README.md, "Version 4:
// geometry"): one resample of the photograph into the frame, doing lens correction (distortion and
// lateral chromatic aberration from a radius table, vignetting as a gain), the manual lens vignette,
// the turns and mirror, straighten and crop. Every number arrives from engine/request/geometry.mjs
// `geometryPlan`, computed once in JavaScript for both hosts; this graph only follows them. Compiled
// by the Linux host's JIT (GeometryHost.cpp) and ahead of time for the browser, beside the scene pass.
//
// The output buffer is a rectangle of the frame (`origin_x`, `origin_y` in output pixels); the input
// a rectangle of the photograph at the render's scale (`input_x`, `input_y` say where), which must
// hold every pixel the output reads (geometry.mjs `sourceBounds`). A point outside the photograph
// takes its nearest edge pixel.
#pragma once

#include <Halide.h>
#include <string>
#include <vector>

namespace fotufilm::immich {

/// The plan's numbers, in the order geometry.mjs GEOMETRY_FIELDS gives them.
enum GeometryField : int {
    kAffine0, kAffine1, kAffine2, kAffine3, kAffine4, kAffine5,  // output pixel centre -> photograph pixel
    kLensOn, kLensX, kLensY, kLensScale,                           // centre, (samples - 1) / reach
    kVignetteAmount, kVignetteStart, kVignetteX, kVignetteY, kVignetteScale,  // 1 / half-diagonal
    kInputScale, kPhotographWidth, kPhotographHeight,               // photograph pixels, at full size
    kGeometryFieldCount
};

struct GeometryGraph {
    Halide::ImageParam input{Halide::Float(32), 3, "immich_geometry_input"};
    Halide::ImageParam table{Halide::Float(32), 2, "immich_geometry_table"};  // (4, samples)
    Halide::Param<int32_t> origin_x{"immich_geometry_origin_x"}, origin_y{"immich_geometry_origin_y"};
    Halide::Param<int32_t> input_x{"immich_geometry_input_x"}, input_y{"immich_geometry_input_y"};
    std::vector<Halide::Param<float>> values;
    Halide::Func output{"immich_geometry"};

    GeometryGraph() {
        for (int i = 0; i < kGeometryFieldCount; ++i)
            values.emplace_back("immich_geometry_value_" + std::to_string(i));
        build();
    }

    std::vector<Halide::Argument> arguments() {
        std::vector<Halide::Argument> list{input, table, origin_x, origin_y, input_x, input_y};
        for (auto &value : values) list.push_back(value);
        return list;
    }

private:
    void build() {
        using Halide::Expr;
        using Halide::Var;
        Var x("x"), y("y"), c("c");
        input.dim(0).set_stride(4);
        input.dim(2).set_min(0).set_extent(4).set_stride(1);
        table.dim(0).set_min(0).set_extent(4).set_stride(1);
        auto v = [&](GeometryField field) { return Expr(values[field]); };

        // The output pixel's centre, then the photograph point it shows (full-size pixels).
        Expr u = Halide::cast<float>(x + origin_x) + 0.5f, w = Halide::cast<float>(y + origin_y) + 0.5f;
        Expr px = v(kAffine0) + v(kAffine1) * u + v(kAffine2) * w;
        Expr py = v(kAffine3) + v(kAffine4) * u + v(kAffine5) * w;

        // Lens correction: the original's point for each channel, from the radius table.
        Expr dx = px - v(kLensX), dy = py - v(kLensY);
        Expr samples = Halide::cast<float>(table.dim(1).extent() - 1);
        Expr position = Halide::clamp(Halide::sqrt(dx * dx + dy * dy) * v(kLensScale), 0.0f, samples);
        Expr low = Halide::clamp(Halide::cast<int32_t>(Halide::floor(position)), 0, table.dim(1).extent() - 2);
        Expr t = position - Halide::cast<float>(low);
        auto entry = [&](int k) { return table(k, low) + t * (table(k, low + 1) - table(k, low)); };
        Expr on = v(kLensOn) != 0.0f;
        Expr gain = Halide::select(on, entry(3), 1.0f);

        // The manual lens vignette, about the photograph's centre: + lightens toward the corners.
        Expr vx = (px - v(kVignetteX)) * v(kVignetteScale), vy = (py - v(kVignetteY)) * v(kVignetteScale);
        Expr reach = Halide::clamp((Halide::sqrt(vx * vx + vy * vy) - v(kVignetteStart)) * 2.0f, 0.0f, 1.0f);
        Expr vignette = 1.0f + v(kVignetteAmount) * reach * reach * (3.0f - 2.0f * reach);

        // Catmull-Rom over 4 × 4 input pixels, clamped to the photograph's edges.
        Expr last_x = Halide::cast<int32_t>(v(kPhotographWidth) * v(kInputScale) + 0.5f) - 1;
        Expr last_y = Halide::cast<int32_t>(v(kPhotographHeight) * v(kInputScale) + 0.5f) - 1;
        auto sample = [&](Expr channel) {
            Expr ratio = Halide::select(on, Halide::select(channel == 0, entry(0), channel == 1, entry(1), entry(2)), 1.0f);
            Expr sx = (v(kLensX) + dx * ratio) * v(kInputScale) - 0.5f;
            Expr sy = (v(kLensY) + dy * ratio) * v(kInputScale) - 0.5f;
            Expr fx = Halide::floor(sx), fy = Halide::floor(sy);
            Expr ix = Halide::cast<int32_t>(fx), iy = Halide::cast<int32_t>(fy);
            Expr tx = sx - fx, ty = sy - fy;
            auto weights = [](Expr s) {
                Expr s2 = s * s, s3 = s2 * s;
                return std::vector<Expr>{(-s3 + 2.0f * s2 - s) * 0.5f, (3.0f * s3 - 5.0f * s2 + 2.0f) * 0.5f,
                                         (-3.0f * s3 + 4.0f * s2 + s) * 0.5f, (s3 - s2) * 0.5f};
            };
            std::vector<Expr> wx = weights(tx), wy = weights(ty);
            Expr sum = 0.0f;
            for (int j = 0; j < 4; ++j) {
                // Held at the photograph's edges, then kept inside the rectangle given (which holds
                // every pixel read: geometry.mjs sourceBounds), so bounds inference asks for no more.
                Expr row = Halide::clamp(Halide::clamp(iy - 1 + j, 0, last_y) - input_y, 0, input.dim(1).extent() - 1);
                Expr across = 0.0f;
                for (int i = 0; i < 4; ++i) {
                    Expr column = Halide::clamp(Halide::clamp(ix - 1 + i, 0, last_x) - input_x, 0, input.dim(0).extent() - 1);
                    across += wx[i] * input(column, row, channel);
                }
                sum += wy[j] * across;
            }
            return sum * gain * vignette;
        };
        output(x, y, c) = Halide::select(c < 3, sample(Halide::min(c, 2)), 1.0f);
        output.output_buffer().dim(0).set_stride(4);
        output.output_buffer().dim(2).set_min(0).set_extent(4).set_stride(1);
        output.bound(c, 0, 4).reorder(c, x, y).unroll(c)
            .vectorize(x, 8, Halide::TailStrategy::GuardWithIf)
            .parallel(y, 8, Halide::TailStrategy::GuardWithIf);
    }
};

} // namespace fotufilm::immich
