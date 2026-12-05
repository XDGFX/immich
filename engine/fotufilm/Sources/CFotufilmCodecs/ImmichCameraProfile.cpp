// Immich fork: not part of Fotufilm. See ImmichCameraProfile.hpp. The pipeline is the DNG
// specification's (1.7.1, chapter 6) as the DNG SDK renders it (dng_render.cpp,
// dng_reference.cpp RefBaselineHueSatMap): camera to XYZ D50 to linear ProPhoto, HueSatMap,
// exposure, LookTables. Where it departs from it (no tone curve, no clipping) is in
// docs/research/camera-profiles.md.
#include "ImmichCameraProfile.hpp"
#include "fotufilm_codecs.h"

#include <cmath>
#include <cstring>

namespace immich_profile {
namespace {

using M3 = std::array<double, 9>;

constexpr uint32_t kVersion = 1;
constexpr uint32_t kMaxSteps = 8;
constexpr uint32_t kMaxEntries = 1u << 20; // per table: hue x sat x val
constexpr uint32_t kMaxEncodeSamples = 1u << 16;

M3 multiply(const M3 &a, const M3 &b) {
    M3 m{};
    for (int r = 0; r < 3; ++r)
        for (int c = 0; c < 3; ++c)
            for (int k = 0; k < 3; ++k) m[r * 3 + c] += a[r * 3 + k] * b[k * 3 + c];
    return m;
}

bool invert(const M3 &m, M3 &out) {
    const double a = m[0], b = m[1], c = m[2], d = m[3], e = m[4], f = m[5], g = m[6], h = m[7],
                 i = m[8];
    const double det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
    if (!std::isfinite(det) || std::fabs(det) < 1e-12) return false;
    out = {(e * i - f * h) / det, (c * h - b * i) / det, (b * f - c * e) / det,
           (f * g - d * i) / det, (a * i - c * g) / det, (c * d - a * f) / det,
           (d * h - e * g) / det, (b * g - a * h) / det, (a * e - b * d) / det};
    return true;
}

std::array<double, 3> apply3(const M3 &m, const std::array<double, 3> &v) {
    return {m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
            m[6] * v[0] + m[7] * v[1] + m[8] * v[2]};
}

std::array<double, 3> xyzOf(double x, double y) { return {x / y, 1, (1 - x - y) / y}; }

/// RGB to XYZ for primaries and a white given as xy.
M3 rgbToXYZ(const double p[8]) {
    const auto r = xyzOf(p[0], p[1]), g = xyzOf(p[2], p[3]), b = xyzOf(p[4], p[5]);
    const auto w = xyzOf(p[6], p[7]);
    M3 primaries{r[0], g[0], b[0], r[1], g[1], b[1], r[2], g[2], b[2]}, inv{};
    invert(primaries, inv);
    const auto s = apply3(inv, w);
    for (int row = 0; row < 3; ++row)
        for (int k = 0; k < 3; ++k) primaries[row * 3 + k] *= s[k];
    return primaries;
}

/// Bradford adaptation from one white to another, both xy.
M3 bradford(double sx, double sy, double dx, double dy) {
    const M3 m{0.8951, 0.2664, -0.1614, -0.7502, 1.7135, 0.0367, 0.0389, -0.0685, 1.0296};
    const auto s = apply3(m, xyzOf(sx, sy)), d = apply3(m, xyzOf(dx, dy));
    const M3 scale{d[0] / s[0], 0, 0, 0, d[1] / s[1], 0, 0, 0, d[2] / s[2]};
    M3 inv{};
    invert(m, inv);
    return multiply(inv, multiply(scale, m));
}

constexpr double kD50x = 0.3457, kD50y = 0.3585, kD65x = 0.3127, kD65y = 0.3290;
constexpr double kProPhoto[8] = {0.7347, 0.2653, 0.1596, 0.8404, 0.0366, 0.0001, kD50x, kD50y};
constexpr double kRec2020[8] = {0.708, 0.292, 0.170, 0.797, 0.131, 0.046, kD65x, kD65y};

double mcCamy(double x, double y) {
    const double n = (x - 0.3320) / (0.1858 - y);
    return 449 * n * n * n + 3525 * n * n + 6823.3 * n + 5520.33;
}

/// A little-endian reader that refuses to read past the end.
struct Reader {
    const uint8_t *data;
    size_t length, at = 0;
    bool ok = true;
    bool need(size_t bytes) {
        if (!ok || bytes > length - at) ok = false;
        return ok;
    }
    uint32_t u32() {
        if (!need(4)) return 0;
        uint32_t v = uint32_t(data[at]) | uint32_t(data[at + 1]) << 8 | uint32_t(data[at + 2]) << 16
            | uint32_t(data[at + 3]) << 24;
        at += 4;
        return v;
    }
    float f32() {
        const uint32_t bits = u32();
        float v;
        std::memcpy(&v, &bits, 4);
        return v;
    }
    double f64() {
        if (!need(8)) return 0;
        uint64_t bits = 0;
        for (int k = 7; k >= 0; --k) bits = bits << 8 | data[at + k];
        at += 8;
        double v;
        std::memcpy(&v, &bits, 8);
        return v;
    }
};

bool finiteMatrix(const M3 &m) {
    for (double v : m)
        if (!std::isfinite(v) || std::fabs(v) > 1e6) return false;
    return true;
}

bool readTable(Reader &in, Table &table, bool pair, std::string &error) {
    table.hue = in.u32();
    table.sat = in.u32();
    table.val = in.u32();
    const uint32_t encoding = in.u32();
    if (!in.ok) return error = "the blob ends inside a table header", false;
    if (table.hue < 1 || table.hue > 360 || table.sat < 2 || table.sat > 256 || table.val < 1
        || table.val > 256 || uint64_t(table.hue) * table.sat * table.val > kMaxEntries)
        return error = "a table's divisions are out of range", false;
    if (encoding > 1) return error = "a table's value encoding is unknown", false;
    table.srgb = encoding == 1;
    const size_t floats = size_t(table.hue) * table.sat * table.val * 3;
    for (auto *entries : {&table.first, &table.second}) {
        if (entries == &table.second && !pair) break;
        if (!in.need(floats * 4)) return error = "the blob ends inside a table", false;
        entries->resize(floats);
        for (size_t k = 0; k < floats; k += 3) {
            const float hue = in.f32(), sat = in.f32(), val = in.f32();
            if (!(std::fabs(hue) <= 360) || !(sat >= 0 && sat <= 64) || !(val >= 0 && val <= 64))
                return error = "a table entry is out of range", false;
            (*entries)[k] = hue;
            (*entries)[k + 1] = sat;
            (*entries)[k + 2] = val;
        }
    }
    return true;
}

// DNG_RGBtoHSV and DNG_HSVtoRGB (dng_utils.h): hue from 0 to 6.
inline void toHSV(float r, float g, float b, float &h, float &s, float &v) {
    v = r > g ? (r > b ? r : b) : (g > b ? g : b);
    const float low = r < g ? (r < b ? r : b) : (g < b ? g : b);
    const float gap = v - low;
    if (gap > 0.0f) {
        if (r == v) {
            h = (g - b) / gap;
            if (h < 0.0f) h += 6.0f;
        } else if (g == v) {
            h = 2.0f + (b - r) / gap;
        } else {
            h = 4.0f + (r - g) / gap;
        }
        s = gap / v;
    } else {
        h = 0.0f;
        s = 0.0f;
    }
}

inline void toRGB(float h, float s, float v, float &r, float &g, float &b) {
    if (s > 0.0f) {
        if (h < 0.0f) h += 6.0f;
        if (h >= 6.0f) h -= 6.0f;
        if (h < 0.0f || h >= 6.0f) h = 0.0f; // only for a NaN or a shift the parser refused
        const int i = int(h);
        const float f = h - float(i);
        const float p = v * (1.0f - s), q = v * (1.0f - s * f), t = v * (1.0f - s * (1.0f - f));
        switch (i) {
        case 0: r = v; g = t; b = p; break;
        case 1: r = q; g = v; b = p; break;
        case 2: r = p; g = v; b = t; break;
        case 3: r = p; g = q; b = v; break;
        case 4: r = t; g = p; b = v; break;
        default: r = v; g = p; b = q; break;
        }
    } else {
        r = g = b = v;
    }
}

/// A piecewise-linear table over 0..1, extended past 1 along its last segment.
inline float lookup(const std::vector<float> &samples, float x) {
    const size_t last = samples.size() - 1;
    if (!(x > 0.0f)) return samples[0];
    const float scaled = x * float(last);
    size_t i = scaled >= float(last) ? last - 1 : size_t(scaled);
    const float f = scaled - float(i);
    return samples[i] + (samples[i + 1] - samples[i]) * f;
}

/// RefBaselineHueSatMap for one colour with no component below zero.
void mapColour(const Table &table, const Resolved &profile, float &r, float &g, float &b) {
    float h, s, v;
    toHSV(r, g, b, h, s, v);
    const float hScale = table.hue < 2 ? 0.0f : float(table.hue) * (1.0f / 6.0f);
    const float sScale = float(table.sat - 1);
    const int maxHueIndex0 = int(table.hue) - 1, maxSatIndex0 = int(table.sat) - 2;
    const int hueStep = int(table.sat), valStep = int(table.hue) * hueStep;
    const float hScaled = h * hScale, sScaled = s * sScale;
    int hIndex0 = int(hScaled), sIndex0 = int(sScaled);
    if (sIndex0 > maxSatIndex0) sIndex0 = maxSatIndex0;
    int hIndex1 = hIndex0 + 1;
    if (hIndex0 >= maxHueIndex0) {
        hIndex0 = maxHueIndex0;
        hIndex1 = 0;
    }
    const float hFract1 = hScaled - float(hIndex0), sFract1 = sScaled - float(sIndex0);
    const float hFract0 = 1.0f - hFract1, sFract0 = 1.0f - sFract1;

    // The value axis, read where the table says (sRGB-encoded or linear), at most 1.
    const bool overRange = v > 1.0f;
    const float pinned = v < 0.0f ? 0.0f : overRange ? 1.0f : v;
    const float vEncoded = table.srgb ? lookup(profile.encode, pinned) : pinned;
    int vIndex0 = 0;
    float vFract1 = 0.0f;
    if (table.val >= 2) {
        const float vScaled = vEncoded * float(table.val - 1);
        vIndex0 = int(vScaled);
        if (vIndex0 > int(table.val) - 2) vIndex0 = int(table.val) - 2;
        vFract1 = vScaled - float(vIndex0);
    }
    const float vFract0 = 1.0f - vFract1;
    const float *base = table.first.data();
    auto at = [&](int vi, int hi, int si) { return base + 3 * (vi * valStep + hi * hueStep + si); };
    float delta[3];
    for (int c = 0; c < 3; ++c) {
        auto plane = [&](int vi) {
            const float lo = hFract0 * at(vi, hIndex0, sIndex0)[c] + hFract1 * at(vi, hIndex1, sIndex0)[c];
            const float hi = hFract0 * at(vi, hIndex0, sIndex0 + 1)[c] + hFract1 * at(vi, hIndex1, sIndex0 + 1)[c];
            return sFract0 * lo + sFract1 * hi;
        };
        delta[c] = table.val >= 2 ? vFract0 * plane(vIndex0) + vFract1 * plane(vIndex0 + 1) : plane(0);
    }
    h += delta[0] * (6.0f / 360.0f);
    s = s * delta[1];
    if (s > 1.0f) s = 1.0f;
    // Value scales as the DNG's within 0..1; above 1 as the ratio the table gives at 1, unclipped.
    float scaled;
    if (table.srgb) {
        float encoded = vEncoded * delta[2];
        if (encoded < 0.0f) encoded = 0.0f;
        scaled = lookup(profile.decode, encoded);
        if (overRange) scaled *= v; // the decoded value at the top division times the excess
    } else {
        scaled = pinned * delta[2];
        if (overRange) scaled = v * delta[2];
    }
    toRGB(h, s, scaled, r, g, b);
}

} // namespace

bool parse(const uint8_t *blob, size_t length, Profile &profile, std::string &error) {
    if (!blob) return error = "no blob", false;
    Reader in{blob, length};
    if (!in.need(4) || std::memcmp(blob, "IMCP", 4) != 0) return error = "not a camera profile blob", false;
    in.at = 4;
    const uint32_t version = in.u32();
    if (version != kVersion) return error = "a camera profile blob of another version", false;
    in.u32(); // flags, none yet
    profile.kelvin1 = in.f64();
    profile.kelvin2 = in.f64();
    for (auto *m : {&profile.colorMatrix1, &profile.colorMatrix2, &profile.forwardMatrix1, &profile.forwardMatrix2})
        for (double &v : *m) v = in.f64();
    if (!in.ok) return error = "the blob ends inside its matrices", false;
    for (double k : {profile.kelvin1, profile.kelvin2})
        if (!(k >= 1000 && k <= 100000)) return error = "an illuminant temperature is out of range", false;
    for (const auto *m : {&profile.colorMatrix1, &profile.colorMatrix2, &profile.forwardMatrix1, &profile.forwardMatrix2})
        if (!finiteMatrix(*m)) return error = "a matrix is not finite", false;
    M3 unused{};
    if (!invert(profile.colorMatrix1, unused) || !invert(profile.colorMatrix2, unused))
        return error = "a colour matrix is singular", false;
    auto empty = [](const M3 &m) {
        for (double v : m)
            if (v != 0) return false;
        return true;
    };
    profile.forward = !empty(profile.forwardMatrix1) || !empty(profile.forwardMatrix2);
    if (profile.forward && (!invert(profile.forwardMatrix1, unused) || !invert(profile.forwardMatrix2, unused)))
        return error = "a forward matrix is singular", false;
    const uint32_t steps = in.u32();
    if (!in.ok || steps > kMaxSteps) return error = "the blob's step count is out of range", false;
    bool srgb = false;
    profile.steps.clear();
    for (uint32_t k = 0; k < steps; ++k) {
        Step step;
        const uint32_t kind = in.u32();
        if (!in.ok || kind > Step::Exposure) return error = "a step of unknown kind", false;
        step.kind = Step::Kind(kind);
        if (step.kind == Step::Exposure) {
            step.factor = in.f32();
            if (!in.ok || !(step.factor > 0 && step.factor <= 256)) return error = "an exposure is out of range", false;
        } else if (!readTable(in, step.table, step.kind == Step::HueSatMap, error)) {
            return false;
        }
        srgb = srgb || step.table.srgb;
        profile.steps.push_back(std::move(step));
    }
    const uint32_t samples = in.u32();
    if (!in.ok || samples > kMaxEncodeSamples || (samples != 0 && samples < 2) || (srgb && samples == 0))
        return error = "the blob's encoding table is out of range", false;
    if (!in.need(size_t(samples) * 8)) return error = "the blob ends inside its encoding table", false;
    for (auto *table : {&profile.encode, &profile.decode}) {
        table->resize(samples);
        for (float &v : *table) {
            v = in.f32();
            if (!std::isfinite(v) || v < 0 || v > 64) return error = "an encoding sample is out of range", false;
        }
    }
    if (in.at != length) return error = "the blob has bytes after its end", false;
    return true;
}

bool resolve(const Profile &profile, const float cameraMatrix[9], const float neutral[3],
             Resolved &resolved, std::string &error) {
    M3 decode{}, decodeInverse{};
    for (int k = 0; k < 9; ++k) decode[k] = cameraMatrix[k];
    if (!finiteMatrix(decode) || !invert(decode, decodeInverse))
        return error = "the original has no camera matrix", false;
    std::array<double, 3> n{};
    for (int c = 0; c < 3; ++c) {
        n[c] = neutral[c];
        if (!(n[c] > 0) || !std::isfinite(n[c])) return error = "the original has no camera neutral", false;
    }
    // The calibrations sorted by temperature; the first's weight by the white's inverse
    // temperature (DNG 1.7.1, p. 99; HueSatMapForWhite_Dual).
    double k1 = profile.kelvin1, k2 = profile.kelvin2;
    M3 cm1 = profile.colorMatrix1, cm2 = profile.colorMatrix2;
    M3 fm1 = profile.forwardMatrix1, fm2 = profile.forwardMatrix2;
    bool swapped = false;
    if (k1 > k2) {
        std::swap(k1, k2);
        std::swap(cm1, cm2);
        std::swap(fm1, fm2);
        swapped = true;
    }
    auto weightAt = [&](double kelvin) {
        return k1 == k2 || kelvin <= k1 ? 1.0 : kelvin >= k2 ? 0.0 : (1 / kelvin - 1 / k2) / (1 / k1 - 1 / k2);
    };
    auto blend = [](const M3 &a, const M3 &b, double w) {
        M3 m;
        for (int i = 0; i < 9; ++i) m[i] = w * a[i] + (1 - w) * b[i];
        return m;
    };
    // The white: where XYZ to camera at its own temperature sends the neutral.
    double kelvin = 5000, x = kD50x, y = kD50y;
    M3 cameraFromXYZ{}, xyzFromCamera{};
    for (int pass = 0; pass < 20; ++pass) {
        cameraFromXYZ = blend(cm1, cm2, weightAt(kelvin));
        if (!invert(cameraFromXYZ, xyzFromCamera)) return error = "a colour matrix is singular", false;
        const auto white = apply3(xyzFromCamera, n);
        const double sum = white[0] + white[1] + white[2];
        if (!(sum > 0) || !(white[1] > 0)) return error = "the neutral is not a colour", false;
        x = white[0] / sum;
        y = white[1] / sum;
        double next = mcCamy(x, y);
        next = next < 1500 ? 1500 : next > 50000 ? 50000 : next;
        const bool settled = std::fabs(next - kelvin) < 0.5;
        kelvin = next;
        if (settled) break;
    }
    const double weight = weightAt(kelvin);
    cameraFromXYZ = blend(cm1, cm2, weight);
    if (!invert(cameraFromXYZ, xyzFromCamera)) return error = "a colour matrix is singular", false;
    // White-balanced camera RGB to XYZ D50, (1, 1, 1) to D50 white at Y = 1.
    M3 cameraToD50{};
    if (profile.forward) {
        cameraToD50 = blend(fm1, fm2, weight);
        // NormalizeForwardMatrix: white-balanced (1, 1, 1) to D50 white.
        const auto one = apply3(cameraToD50, {1, 1, 1});
        const auto d50 = xyzOf(kD50x, kD50y);
        for (int r = 0; r < 3; ++r) {
            if (!(std::fabs(one[r]) > 1e-9)) return error = "a forward matrix sends white to nothing", false;
            for (int c = 0; c < 3; ++c) cameraToD50[r * 3 + c] *= d50[r] / one[r];
        }
    } else {
        const M3 unbalance{n[0], 0, 0, 0, n[1], 0, 0, 0, n[2]};
        cameraToD50 = multiply(bradford(x, y, kD50x, kD50y), multiply(xyzFromCamera, unbalance));
        const double white = cameraToD50[3] + cameraToD50[4] + cameraToD50[5];
        if (!(white > 0)) return error = "the neutral is not a colour", false;
        for (double &v : cameraToD50) v /= white;
    }
    M3 proPhotoToXYZ = rgbToXYZ(kProPhoto), xyzToProPhoto{}, rec2020ToXYZ = rgbToXYZ(kRec2020), xyzToRec2020{};
    invert(proPhotoToXYZ, xyzToProPhoto);
    invert(rec2020ToXYZ, xyzToRec2020);
    const M3 in = multiply(xyzToProPhoto, multiply(cameraToD50, decodeInverse));
    const M3 out = multiply(xyzToRec2020, multiply(bradford(kD50x, kD50y, kD65x, kD65y), proPhotoToXYZ));
    if (!finiteMatrix(in) || !finiteMatrix(out)) return error = "the profile's matrices are not finite", false;
    for (int k = 0; k < 9; ++k) {
        resolved.toProPhoto[k] = float(in[k]);
        resolved.fromProPhoto[k] = float(out[k]);
    }
    resolved.kelvin = kelvin;
    resolved.weight = weight;
    resolved.encode = profile.encode;
    resolved.decode = profile.decode;
    resolved.steps.clear();
    for (const Step &step : profile.steps) {
        Step one = step;
        if (step.kind == Step::HueSatMap) {
            // The pair blended entry by entry with the white's weight (dng_hue_sat_map::Interpolate).
            const auto &low = swapped ? step.table.second : step.table.first;
            const auto &high = swapped ? step.table.first : step.table.second;
            const float w = float(weight);
            for (size_t i = 0; i < one.table.first.size(); ++i)
                one.table.first[i] = w * low[i] + (1.0f - w) * high[i];
            one.table.second.clear();
        }
        resolved.steps.push_back(std::move(one));
    }
    return true;
}

void apply(const Resolved &resolved, float *pixels, size_t count, uint32_t stride) {
    const auto &a = resolved.toProPhoto, &z = resolved.fromProPhoto;
    for (size_t i = 0; i < count; ++i) {
        float *p = pixels + i * stride;
        float r = a[0] * p[0] + a[1] * p[1] + a[2] * p[2];
        float g = a[3] * p[0] + a[4] * p[1] + a[5] * p[2];
        float b = a[6] * p[0] + a[7] * p[1] + a[8] * p[2];
        // A non-finite sample would reach the tables' float-to-int index casts, whose result is
        // undefined (and could differ between hosts): it takes the matrices only.
        const bool finite = std::isfinite(r) && std::isfinite(g) && std::isfinite(b);
        for (const Step &step : resolved.steps) {
            if (!finite) break;
            if (step.kind == Step::Exposure) {
                r *= step.factor;
                g *= step.factor;
                b *= step.factor;
                continue;
            }
            // The table maps the colour without its negative parts, which are added back after.
            const float lr = r < 0.0f ? r : 0.0f, lg = g < 0.0f ? g : 0.0f, lb = b < 0.0f ? b : 0.0f;
            float cr = r - lr, cg = g - lg, cb = b - lb;
            mapColour(step.table, resolved, cr, cg, cb);
            r = cr + lr;
            g = cg + lg;
            b = cb + lb;
        }
        p[0] = z[0] * r + z[1] * g + z[2] * b;
        p[1] = z[3] * r + z[4] * g + z[5] * b;
        p[2] = z[6] * r + z[7] * g + z[8] * b;
    }
}

} // namespace immich_profile

extern "C" int32_t ffc_camera_profile_apply(const uint8_t *blob, size_t length, float *pixels,
                                            size_t count, uint32_t stride, const float camera_matrix[9],
                                            const float camera_neutral[3], char *error, size_t error_size) {
    std::string reason;
    immich_profile::Profile profile;
    immich_profile::Resolved resolved;
    const bool ok = (stride == 3 || stride == 4) && (pixels || count == 0)
        && immich_profile::parse(blob, length, profile, reason)
        && immich_profile::resolve(profile, camera_matrix, camera_neutral, resolved, reason);
    if (!ok) {
        if (reason.empty()) reason = "invalid pixels";
        if (error && error_size) {
            std::strncpy(error, reason.c_str(), error_size - 1);
            error[error_size - 1] = 0;
        }
        return 1;
    }
    immich_profile::apply(resolved, pixels, count, stride);
    return 0;
}
