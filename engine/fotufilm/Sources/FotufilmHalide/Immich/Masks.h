// Immich fork: not part of Fotufilm. Masks (engine/request/README.md, "Version 5: masks") in plain
// C++: the blob engine/request/masks.mjs writes, and each mask's weight at the pixels of any
// rectangle of the frame, by the edit model's definition (packages/edit-model/src/masks.ts
// maskWeight) in doubles. Shared by the Linux host, the browser's wasm adapter and the tests. Each
// pixel is evaluated alone, so a rectangle's weights are the whole frame's there. No fused
// multiply-adds, and no libm but sqrt and ceil, which are exact, so every host agrees.
#pragma once

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <limits>
#include <stdexcept>
#include <utility>
#include <vector>
#if !defined(__EMSCRIPTEN__) || defined(__EMSCRIPTEN_PTHREADS__)
#include <thread>
#endif

namespace fotufilm::immich {

/// What a mask applies at weight 1, engine/request/masks.mjs LOCAL_FIELDS order.
enum LocalField : int {
    kLocalExposure, kLocalContrast, kLocalHighlights, kLocalShadows, kLocalWhites, kLocalBlacks,
    kLocalWhiteBalanceRed, kLocalWhiteBalanceGreen, kLocalWhiteBalanceBlue, kLocalSaturation, kLocalHue,
    kLocalSwatchRed, kLocalSwatchGreen, kLocalSwatchBlue,
    kLocalTexture, kLocalClarity, kLocalDehaze, kLocalSharpness, kLocalNoise,
    kLocalFieldCount
};

constexpr int kMaskBlobFormat = 1;
enum MaskKind : int { kMaskBrush, kMaskLinear, kMaskRadial };
enum MaskOp : int { kMaskAdd, kMaskSubtract, kMaskIntersect };

struct MaskStroke {
    double size = 0, feather = 0, flow = 0, density = 0;
    bool erase = false;
    std::vector<double> points;  // x, y pairs, turned-photograph fractions
};

struct MaskComponent {
    int kind = kMaskLinear, op = kMaskAdd;
    bool invert = false;
    /// Linear: a.x, a.y, b.x, b.y. Radial: c.x, c.y, rx, ry, cos, sin, feather.
    double shape[7] = {};
    std::vector<MaskStroke> strokes;
};

struct LocalMask {
    float values[kLocalFieldCount] = {};
    std::vector<MaskComponent> comps;
};

struct MaskSet {
    /// Frame fractions (s, t) to turned-photograph fractions: x = a0 + a1 s + a2 t, y = a3 + a4 s + a5 t.
    double affine[6] = {0, 1, 0, 0, 0, 1};
    /// The turned photograph in full-size frame widths; 0 when it is the frame itself.
    double width = 0, height = 0;
    bool turned = false;
    float exposure_gain = 1;
    std::vector<LocalMask> masks;

    bool empty() const { return masks.empty(); }
    /// Whether any mask applies `field`.
    bool uses(int field) const {
        for (const LocalMask &mask : masks)
            if (mask.values[field] != 0.0f) return true;
        return false;
    }
};

/// Reads engine/request/masks.mjs maskBlob; throws std::invalid_argument for anything malformed.
inline MaskSet read_masks(const double *blob, int64_t length) {
    MaskSet set;
    if (!blob || length == 0) return set;
    int64_t at = 0;
    auto next = [&]() {
        if (at >= length) throw std::invalid_argument("the masks blob ends early");
        const double value = blob[at++];
        if (!std::isfinite(value)) throw std::invalid_argument("the masks blob holds a non-finite number");
        return value;
    };
    auto count = [&](double most) {
        const double value = next();
        if (value < 0 || value > most || value != std::floor(value))
            throw std::invalid_argument("the masks blob holds a bad count");
        return int64_t(value);
    };
    if (next() != kMaskBlobFormat) throw std::invalid_argument("the masks blob is of another format");
    const int64_t masks = count(32);
    for (double &a : set.affine) a = next();
    set.width = next();
    set.height = next();
    set.turned = next() != 0;
    set.exposure_gain = float(next());
    if (count(1000) != kLocalFieldCount) throw std::invalid_argument("the masks blob has another field count");
    for (int64_t m = 0; m < masks; ++m) {
        LocalMask mask;
        for (float &value : mask.values) value = float(next());
        const int64_t comps = count(32);
        for (int64_t c = 0; c < comps; ++c) {
            MaskComponent comp;
            comp.kind = int(count(2));
            comp.op = int(count(2));
            comp.invert = count(1) != 0;
            if (comp.kind == kMaskLinear) {
                for (int i = 0; i < 4; ++i) comp.shape[i] = next();
            } else if (comp.kind == kMaskRadial) {
                for (double &value : comp.shape) value = next();
            } else {
                const int64_t strokes = count(1000);
                for (int64_t s = 0; s < strokes; ++s) {
                    MaskStroke stroke;
                    stroke.size = next();
                    stroke.feather = next();
                    stroke.flow = next();
                    stroke.density = next();
                    stroke.erase = count(1) != 0;
                    const int64_t points = count(10000);
                    stroke.points.resize(size_t(2 * points));
                    for (double &value : stroke.points) value = next();
                    comp.strokes.push_back(std::move(stroke));
                }
            }
            mask.comps.push_back(std::move(comp));
        }
        set.masks.push_back(std::move(mask));
    }
    if (at != length) throw std::invalid_argument("the masks blob runs on past its masks");
    return set;
}

namespace mask_detail {

inline double smoothstep(double t) {
#pragma clang fp contract(off)
    const double x = std::min(1.0, std::max(0.0, t));
    return x * x * (3 - 2 * x);
}

inline double combine(double selected, double weight, int op) {
#pragma clang fp contract(off)
    if (op == kMaskSubtract) return selected * (1 - weight);
    if (op == kMaskIntersect) return selected * weight;
    return selected + weight - selected * weight;
}

/// One stroke at the render's scale: its flattened path (masks.ts strokePath) and an index for the
/// distance from a pixel to it.
class StrokePath {
public:
    double radius = 0, core = 0, flow = 0, density = 0;
    bool erase = false, empty = true;
    /// The path's box grown by the radius: no pixel outside it is covered.
    double x0 = 0, y0 = 0, x1 = 0, y1 = 0;

    StrokePath(const MaskStroke &stroke, double width, double height) {
#pragma clang fp contract(off)
        flow = stroke.flow;
        density = stroke.density;
        erase = stroke.erase;
        const size_t n = stroke.points.size() / 2;
        if (n == 0) return;
        empty = false;
        radius = (stroke.size / 100 * 0.25) * std::max(width, height);
        core = radius * (1 - stroke.feather / 100);
        std::vector<double> px(2 * n);
        for (size_t i = 0; i < n; ++i) {
            px[2 * i] = stroke.points[2 * i] * width;
            px[2 * i + 1] = stroke.points[2 * i + 1] * height;
        }
        if (n <= 2) {
            path_ = px;
        } else {
            path_ = {px[0], px[1]};
            double fx = px[0], fy = px[1];
            for (size_t i = 1; i + 1 < n; ++i) {
                const double cx = px[2 * i], cy = px[2 * i + 1];
                const bool last = i == n - 2;
                const double tx = last ? px[2 * i + 2] : (cx + px[2 * i + 2]) / 2;
                const double ty = last ? px[2 * i + 3] : (cy + px[2 * i + 3]) / 2;
                const double length = std::sqrt((cx - fx) * (cx - fx) + (cy - fy) * (cy - fy))
                    + std::sqrt((tx - cx) * (tx - cx) + (ty - cy) * (ty - cy));
                const int64_t pieces = std::max<int64_t>(1, int64_t(std::ceil(length / 2)));
                for (int64_t piece = 1; piece <= pieces; ++piece) {
                    const double t = double(piece) / double(pieces), u = 1 - t;
                    path_.push_back(u * u * fx + 2 * u * t * cx + t * t * tx);
                    path_.push_back(u * u * fy + 2 * u * t * cy + t * t * ty);
                }
                fx = tx;
                fy = ty;
            }
        }
        // A lone point is a segment from it to itself.
        if (path_.size() == 2) path_.insert(path_.end(), {path_[0], path_[1]});
        index();
    }

    /// The pixel's coverage before flow and density (masks.ts strokeCoverage).
    double coverage(double x, double y) const {
#pragma clang fp contract(off)
        const double distance = nearest(x, y);
        if (distance <= core) return 1;
        return distance >= radius ? 0 : 1 - smoothstep((distance - core) / (radius - core));
    }

    /// masks.ts applyStroke.
    double apply(double value, double coverage) const {
#pragma clang fp contract(off)
        const double rate = flow / 100 * coverage;
        const double d = density / 100;
        if (erase) {
            const double floor = 1 - d;
            return value > floor ? value - (value - floor) * rate : value;
        }
        return value < d ? value + (d - value) * rate : value;
    }

private:
    static constexpr size_t kChunk = 16;  // segments a box holds
    std::vector<double> path_;  // x, y pairs
    struct Box {
        double x0, y0, x1, y1;
        size_t first, last;  // segments [first, last); segment i joins points i and i + 1
    };
    std::vector<Box> boxes_;
    double cell_ = 1;
    int64_t columns_ = 0, rows_ = 0;
    std::vector<uint32_t> starts_, members_;  // per cell, the boxes within the radius of it

    void index() {
        const size_t segments = path_.size() / 2 - 1;
        x0 = y0 = std::numeric_limits<double>::infinity();
        x1 = y1 = -x0;
        for (size_t first = 0; first < segments; first += kChunk) {
            Box box{x0, y0, x1, y1, first, std::min(segments, first + kChunk)};
            box.x0 = box.y0 = std::numeric_limits<double>::infinity();
            box.x1 = box.y1 = -box.x0;
            for (size_t p = first; p <= box.last; ++p) {
                box.x0 = std::min(box.x0, path_[2 * p]);
                box.x1 = std::max(box.x1, path_[2 * p]);
                box.y0 = std::min(box.y0, path_[2 * p + 1]);
                box.y1 = std::max(box.y1, path_[2 * p + 1]);
            }
            boxes_.push_back(box);
            x0 = std::min(x0, box.x0);
            y0 = std::min(y0, box.y0);
            x1 = std::max(x1, box.x1);
            y1 = std::max(y1, box.y1);
        }
        x0 -= radius;
        y0 -= radius;
        x1 += radius;
        y1 += radius;
        // Cells about the radius across, fewer for a long thin stroke: at most four million.
        cell_ = std::max(8.0, radius);
        while (((x1 - x0) / cell_ + 1) * ((y1 - y0) / cell_ + 1) > 4.0e6) cell_ *= 2;
        columns_ = int64_t((x1 - x0) / cell_) + 1;
        rows_ = int64_t((y1 - y0) / cell_) + 1;
        std::vector<uint32_t> counts(size_t(columns_ * rows_ + 1), 0);
        auto each_cell = [&](const Box &box, auto &&visit) {
            const int64_t c0 = int64_t((box.x0 - radius - x0) / cell_), c1 = int64_t((box.x1 + radius - x0) / cell_);
            const int64_t r0 = int64_t((box.y0 - radius - y0) / cell_), r1 = int64_t((box.y1 + radius - y0) / cell_);
            for (int64_t r = std::max<int64_t>(0, r0); r <= std::min(rows_ - 1, r1); ++r)
                for (int64_t c = std::max<int64_t>(0, c0); c <= std::min(columns_ - 1, c1); ++c) visit(size_t(r * columns_ + c));
        };
        for (const Box &box : boxes_) each_cell(box, [&](size_t cell) { ++counts[cell + 1]; });
        for (size_t i = 1; i < counts.size(); ++i) counts[i] += counts[i - 1];
        starts_ = counts;
        members_.resize(counts.back());
        for (uint32_t b = 0; b < boxes_.size(); ++b) each_cell(boxes_[b], [&](size_t cell) { members_[counts[cell]++] = b; });
    }

    /// The distance from (x, y) to the path, exactly, where it is no more than the radius; past it,
    /// some distance beyond the radius.
    double nearest(double x, double y) const {
#pragma clang fp contract(off)
        const double far = std::numeric_limits<double>::infinity();
        if (x < x0 || y < y0 || x > x1 || y > y1) return far;
        const size_t cell = size_t(int64_t((y - y0) / cell_) * columns_ + int64_t((x - x0) / cell_));
        // The boxes within the radius, nearest first: once one is further than the best distance
        // so far, so are the rest.
        constexpr size_t kNear = 64;
        std::pair<double, uint32_t> near[kNear];
        std::vector<std::pair<double, uint32_t>> more;
        size_t count = 0;
        for (uint32_t i = starts_[cell]; i < starts_[cell + 1]; ++i) {
            const Box &box = boxes_[members_[i]];
            const double bx = std::max(0.0, std::max(box.x0 - x, x - box.x1));
            const double by = std::max(0.0, std::max(box.y0 - y, y - box.y1));
            const double bound = std::sqrt(bx * bx + by * by);
            if (bound > radius) continue;
            if (count < kNear) near[count++] = {bound, members_[i]};
            else more.push_back({bound, members_[i]});
        }
        if (!more.empty()) more.insert(more.begin(), near, near + count);
        std::pair<double, uint32_t> *first = more.empty() ? near : more.data();
        std::pair<double, uint32_t> *last = first + (more.empty() ? count : more.size());
        std::sort(first, last);
        double best = far;
        for (const auto *candidate = first; candidate != last; ++candidate) {
            if (candidate->first > std::min(best, radius)) break;
            const Box &box = boxes_[candidate->second];
            for (size_t s = box.first; s < box.last; ++s) {
                const double ax = path_[2 * s], ay = path_[2 * s + 1];
                const double dx = path_[2 * s + 2] - ax, dy = path_[2 * s + 3] - ay;
                const double length = dx * dx + dy * dy;
                const double t = length == 0 ? 0 : std::min(1.0, std::max(0.0, ((x - ax) * dx + (y - ay) * dy) / length));
                const double ex = x - (ax + t * dx), ey = y - (ay + t * dy);
                best = std::min(best, std::sqrt(ex * ex + ey * ey));
            }
        }
        return best;
    }
};

} // namespace mask_detail

/// The masks at one frame size: each mask's weight at any rectangle of the frame's pixels.
class MaskRaster {
public:
    MaskRaster(const MaskSet &set, int32_t frame_width, int32_t frame_height) : set_(set) {
#pragma clang fp contract(off)
        frame_width_ = std::max(1, frame_width);
        frame_height_ = std::max(1, frame_height);
        if (set.width > 0) {
            width_ = set.width * frame_width_;
            height_ = set.height * frame_width_;
        } else {
            width_ = set.turned ? frame_height_ : frame_width_;
            height_ = set.turned ? frame_width_ : frame_height_;
        }
        for (const LocalMask &mask : set.masks) {
            std::vector<std::vector<mask_detail::StrokePath>> comps;
            for (const MaskComponent &comp : mask.comps) {
                std::vector<mask_detail::StrokePath> strokes;
                if (comp.kind == kMaskBrush)
                    for (const MaskStroke &stroke : comp.strokes) strokes.emplace_back(stroke, width_, height_);
                comps.push_back(std::move(strokes));
            }
            paths_.push_back(std::move(comps));
        }
    }

    size_t count() const { return set_.masks.size(); }

    /// Where the frame's pixel (x, y), at its centre, lies in the turned photograph at the render's
    /// scale, in its pixels.
    void turned_point(double x, double y, double &px, double &py) const {
#pragma clang fp contract(off)
        const double s = (x + 0.5) / frame_width_, t = (y + 0.5) / frame_height_;
        const double *a = set_.affine;
        px = (a[0] + a[1] * s + a[2] * t) * width_;
        py = (a[3] + a[4] * s + a[5] * t) * height_;
    }

    /// Each mask's weight at the frame's pixels (x, y)…(x + w, y + h): `count()` planes of w × h
    /// floats, row by row, into `weights`.
    void rasterise(int32_t x, int32_t y, int32_t w, int32_t h, float *weights) const {
#pragma clang fp contract(off)
        const size_t pixels = size_t(w) * size_t(h);
        std::vector<double> selected(pixels), own(pixels);
        for (size_t m = 0; m < set_.masks.size(); ++m) {
            const LocalMask &mask = set_.masks[m];
            std::fill(selected.begin(), selected.end(), 0.0);
            for (size_t c = 0; c < mask.comps.size(); ++c) {
                const MaskComponent &comp = mask.comps[c];
                shape(comp, paths_[m][c], x, y, w, h, own);
                const int op = c == 0 ? kMaskAdd : comp.op;
                for (size_t i = 0; i < pixels; ++i)
                    selected[i] = mask_detail::combine(selected[i], comp.invert ? 1 - own[i] : own[i], op);
            }
            float *plane = weights + m * pixels;
            for (size_t i = 0; i < pixels; ++i) plane[i] = float(selected[i]);
        }
    }

private:
    MaskSet set_;
    int32_t frame_width_ = 1, frame_height_ = 1;
    double width_ = 1, height_ = 1;
    std::vector<std::vector<std::vector<mask_detail::StrokePath>>> paths_;

    /// A component's own weight (masks.ts shapeWeight) at each pixel of the rectangle.
    void shape(const MaskComponent &comp, const std::vector<mask_detail::StrokePath> &strokes, int32_t x,
               int32_t y, int32_t w, int32_t h, std::vector<double> &out) const {
        if (comp.kind == kMaskBrush) {
            std::fill(out.begin(), out.end(), 0.0);
            // Each band of rows takes every stroke in order: a pixel's strokes stay in order.
            in_bands(h, [&](int32_t from, int32_t to) {
                for (const mask_detail::StrokePath &stroke : strokes) {
                    if (stroke.empty) continue;
                    int32_t left, top, right, bottom;
                    if (!covered(stroke, x, y, w, h, left, top, right, bottom)) continue;
                    for (int32_t j = std::max(top, from); j < std::min(bottom, to); ++j)
                        for (int32_t i = left; i < right; ++i) {
                            double px, py;
                            turned_point(x + i, y + j, px, py);
                            double &value = out[size_t(j) * w + i];
                            value = stroke.apply(value, stroke.coverage(px, py));
                        }
                }
            });
            return;
        }
        in_bands(h, [&](int32_t from, int32_t to) { gradient(comp, x, y, w, from, to, out); });
    }

    /// Runs `work(from, to)` over bands of rows [0, rows), on threads where the host has them.
    template <typename Work>
    static void in_bands(int32_t rows, Work &&work) {
#if defined(__EMSCRIPTEN__) && !defined(__EMSCRIPTEN_PTHREADS__)
        work(0, rows);
#else
        const int32_t threads = std::max(1, std::min<int32_t>(int32_t(std::thread::hardware_concurrency()), rows / 16));
        if (threads == 1) return work(0, rows);
        std::vector<std::thread> running;
        for (int32_t t = 1; t < threads; ++t)
            running.emplace_back([&, t] { work(int32_t(int64_t(rows) * t / threads), int32_t(int64_t(rows) * (t + 1) / threads)); });
        work(0, int32_t(int64_t(rows) / threads));
        for (std::thread &thread : running) thread.join();
#endif
    }

    /// A linear or radial gradient's weight at rows [from, to) of the rectangle.
    void gradient(const MaskComponent &comp, int32_t x, int32_t y, int32_t w, int32_t from, int32_t to,
                  std::vector<double> &out) const {
#pragma clang fp contract(off)
        using mask_detail::smoothstep;
        const double *g = comp.shape;
        for (int32_t j = from; j < to; ++j)
            for (int32_t i = 0; i < w; ++i) {
                double px, py;
                turned_point(x + i, y + j, px, py);
                double weight = 0;
                if (comp.kind == kMaskLinear) {
                    const double ax = g[0] * width_, ay = g[1] * height_;
                    const double dx = g[2] * width_ - ax, dy = g[3] * height_ - ay;
                    const double length = dx * dx + dy * dy;
                    weight = length == 0 ? 0 : 1 - smoothstep(((px - ax) * dx + (py - ay) * dy) / length);
                } else {
                    const double rx = g[2] * width_, ry = g[3] * height_;
                    if (rx > 0 && ry > 0) {
                        const double dx = px - g[0] * width_, dy = py - g[1] * height_;
                        const double u = (dx * g[4] + dy * g[5]) / rx, v = (-dx * g[5] + dy * g[4]) / ry;
                        const double distance = std::sqrt(u * u + v * v), core = 1 - g[6] / 100;
                        weight = distance <= core ? 1 : distance >= 1 ? 0 : 1 - smoothstep((distance - core) / (1 - core));
                    }
                }
                out[size_t(j) * w + i] = weight;
            }
    }

    /// The rectangle's pixels a stroke may cover (its grown box taken back into the frame), as
    /// [left, right) × [top, bottom) of the rectangle; false when none.
    bool covered(const mask_detail::StrokePath &stroke, int32_t x, int32_t y, int32_t w, int32_t h, int32_t &left,
                 int32_t &top, int32_t &right, int32_t &bottom) const {
#pragma clang fp contract(off)
        // The frame pixel → turned pixel map is affine; invert it for the box's corners.
        double ox, oy, ux, uy, vx, vy;
        turned_point(0, 0, ox, oy);
        turned_point(1, 0, ux, uy);
        turned_point(0, 1, vx, vy);
        ux -= ox, uy -= oy, vx -= ox, vy -= oy;
        const double det = ux * vy - vx * uy;
        if (det == 0) return false;
        double fx0 = std::numeric_limits<double>::infinity(), fy0 = fx0, fx1 = -fx0, fy1 = -fx0;
        for (double cx : {stroke.x0, stroke.x1})
            for (double cy : {stroke.y0, stroke.y1}) {
                const double dx = cx - ox, dy = cy - oy;
                const double fx = (dx * vy - dy * vx) / det, fy = (ux * dy - uy * dx) / det;
                fx0 = std::min(fx0, fx), fx1 = std::max(fx1, fx), fy0 = std::min(fy0, fy), fy1 = std::max(fy1, fy);
            }
        auto clampi = [](double v, int32_t lo, int32_t hi) {
            return int32_t(std::min<double>(hi, std::max<double>(lo, v)));
        };
        left = clampi(std::floor(fx0) - 1 - x, 0, w);
        right = clampi(std::ceil(fx1) + 2 - x, 0, w);
        top = clampi(std::floor(fy0) - 1 - y, 0, h);
        bottom = clampi(std::ceil(fy1) + 2 - y, 0, h);
        return left < right && top < bottom;
    }
};

} // namespace fotufilm::immich
