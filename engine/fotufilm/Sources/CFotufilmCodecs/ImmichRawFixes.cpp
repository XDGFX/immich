// Immich fork: not part of Fotufilm. See ImmichRawFixes.hpp.
#if !defined(__APPLE__) || defined(FFC_PORTABLE_CODECS)
#include "ImmichRawFixes.hpp"

#if __has_include(<libraw/libraw.h>)
#include <libraw/libraw.h>
#else
#include <libraw.h>
#endif

#include <algorithm>
#include <array>
#include <cmath>
#include <cstring>
#include <functional>

namespace immich_fixes {
namespace {

// TIFF tags read here.
constexpr uint16_t kSubIFDs = 330, kAsShotWhiteXY = 50729;
constexpr uint16_t kOpcodeList[3] = {51008, 51009, 51022};

/// Bounds-checked reads from a TIFF file in its own byte order.
struct TIFF {
    const std::vector<uint8_t> &bytes;
    bool little = true;

    bool valid() const {
        return bytes.size() > 8 && ((bytes[0] == 'I' && bytes[1] == 'I') || (bytes[0] == 'M' && bytes[1] == 'M'));
    }
    uint32_t u16(size_t at) const {
        if (at + 2 > bytes.size()) return 0;
        return little ? bytes[at] | bytes[at + 1] << 8 : bytes[at] << 8 | bytes[at + 1];
    }
    uint32_t u32(size_t at) const {
        if (at + 4 > bytes.size()) return 0;
        return little ? u16(at) | u16(at + 2) << 16 : u16(at) << 16 | u16(at + 2);
    }

    struct Entry {
        uint16_t tag, type;
        uint32_t count;
        size_t value; // offset of the value bytes
    };

    /// Calls `visit` for every entry of IFD0 and of each sub-IFD it lists, depth first.
    void walk(const std::function<void(const Entry &)> &visit) const {
        std::vector<uint32_t> pending{u32(4)};
        int budget = 64; // malformed files can point IFDs at each other
        while (!pending.empty() && budget-- > 0) {
            const uint32_t ifd = pending.back();
            pending.pop_back();
            const uint32_t count = u16(ifd);
            if (!ifd || ifd + 2 + size_t(count) * 12 > bytes.size()) continue;
            for (uint32_t i = 0; i < count; ++i) {
                const size_t at = ifd + 2 + size_t(i) * 12;
                Entry entry{uint16_t(u16(at)), uint16_t(u16(at + 2)), u32(at + 4), 0};
                const size_t size = entry.count * size_t(typeSize(entry.type));
                entry.value = size <= 4 ? at + 8 : u32(at + 8);
                if (entry.value + size > bytes.size()) continue;
                if (entry.tag == kSubIFDs && (entry.type == 4 || entry.type == 13))
                    for (uint32_t k = 0; k < entry.count; ++k) pending.push_back(u32(entry.value + 4 * k));
                visit(entry);
            }
        }
    }

    static int typeSize(uint16_t type) {
        switch (type) {
        case 3: case 8: return 2;
        case 4: case 9: case 11: case 13: return 4;
        case 5: case 10: case 12: return 8;
        default: return 1;
        }
    }
};

/// Big-endian reads within one opcode list.
struct Reader {
    const uint8_t *data;
    size_t length, at = 0;
    bool ok = true;

    uint32_t u32() {
        if (at + 4 > length) { ok = false; return 0; }
        const uint32_t v = uint32_t(data[at]) << 24 | uint32_t(data[at + 1]) << 16 | uint32_t(data[at + 2]) << 8 | data[at + 3];
        at += 4;
        return v;
    }
    double f64() {
        const uint64_t high = u32(), low = u32();
        const uint64_t bits = high << 32 | low;
        double v;
        std::memcpy(&v, &bits, 8);
        return v;
    }
    float f32() {
        const uint32_t bits = u32();
        float v;
        std::memcpy(&v, &bits, 4);
        return v;
    }
};

using Matrix = std::array<double, 9>;

Matrix multiply(const Matrix &a, const Matrix &b) {
    Matrix m{};
    for (int r = 0; r < 3; ++r)
        for (int c = 0; c < 3; ++c)
            for (int k = 0; k < 3; ++k) m[r * 3 + c] += a[r * 3 + k] * b[k * 3 + c];
    return m;
}

double illuminantKelvin(int code) {
    switch (code) {
    case 1: case 4: case 9: return 5500;
    case 2: case 14: return 4150;
    case 3: return 2850;
    case 10: return 6500;
    case 11: return 7500;
    case 12: return 6430;
    case 13: return 5000;
    case 15: return 3450;
    case 16: return 2940;
    case 17: return 2856;
    case 18: return 4874;
    case 19: return 6774;
    case 20: return 5503;
    case 21: return 6504;
    case 22: return 7504;
    case 23: return 5003;
    case 24: return 3200;
    default: return 0;
    }
}

} // namespace

float GainMap::at(double v, double h, uint32_t mapPlane) const {
    if (gains.empty() || !pointsV || !pointsH) return 1;
    const uint32_t p = std::min(mapPlane, mapPlanes - 1);
    const double rv = pointsV > 1 && spacingV > 0 ? std::clamp((v - originV) / spacingV, 0.0, double(pointsV - 1)) : 0;
    const double rh = pointsH > 1 && spacingH > 0 ? std::clamp((h - originH) / spacingH, 0.0, double(pointsH - 1)) : 0;
    const uint32_t i = std::min(uint32_t(rv), pointsV > 1 ? pointsV - 2 : 0);
    const uint32_t j = std::min(uint32_t(rh), pointsH > 1 ? pointsH - 2 : 0);
    const double fv = pointsV > 1 ? rv - i : 0, fh = pointsH > 1 ? rh - j : 0;
    auto g = [&](uint32_t row, uint32_t column) {
        row = std::min(row, pointsV - 1);
        column = std::min(column, pointsH - 1);
        return double(gains[(size_t(row) * pointsH + column) * mapPlanes + p]);
    };
    return float((g(i, j) * (1 - fh) + g(i, j + 1) * fh) * (1 - fv)
                 + (g(i + 1, j) * (1 - fh) + g(i + 1, j + 1) * fh) * fv);
}

float GainMap::maxGain() const {
    return gains.empty() ? 1 : *std::max_element(gains.begin(), gains.end());
}

std::vector<GainMap> parseGainMaps(const uint8_t *data, size_t length) {
    std::vector<GainMap> maps;
    Reader in{data, length};
    const uint32_t count = in.u32();
    for (uint32_t n = 0; n < count && in.ok; ++n) {
        const uint32_t id = in.u32();
        in.u32(); // DNG version
        in.u32(); // flags
        const uint32_t bytes = in.u32();
        const size_t end = in.at + bytes;
        if (!in.ok || end > length) break;
        if (id == 9) {
            GainMap map;
            map.top = in.u32(); map.left = in.u32(); map.bottom = in.u32(); map.right = in.u32();
            map.plane = in.u32(); map.planes = in.u32(); map.rowPitch = in.u32(); map.colPitch = in.u32();
            map.pointsV = in.u32(); map.pointsH = in.u32();
            map.spacingV = in.f64(); map.spacingH = in.f64(); map.originV = in.f64(); map.originH = in.f64();
            map.mapPlanes = in.u32();
            const uint64_t values = uint64_t(map.pointsV) * map.pointsH * map.mapPlanes;
            if (in.ok && map.mapPlanes && values && values * 4 <= end - in.at && map.rowPitch && map.colPitch) {
                map.gains.resize(size_t(values));
                for (auto &gain : map.gains) gain = in.f32();
                if (in.ok) maps.push_back(std::move(map));
            }
        }
        in.at = end;
    }
    return maps;
}

std::vector<GainMap> readGainMaps(const std::vector<uint8_t> &file, int list) {
    TIFF tiff{file};
    if (list < 1 || list > 3 || !tiff.valid()) return {};
    tiff.little = file[0] == 'I';
    std::vector<GainMap> maps;
    tiff.walk([&](const TIFF::Entry &entry) {
        if (entry.tag != kOpcodeList[list - 1]) return;
        auto found = parseGainMaps(file.data() + entry.value, entry.count);
        maps.insert(maps.end(), found.begin(), found.end());
    });
    return maps;
}

void seedAsShotWhite(LibRaw &raw, const std::vector<uint8_t> &file) {
    auto &data = raw.imgdata;
    // A file that states no white at all is balanced on daylight, predictably, not by grey-world.
    data.rawparams.options |= LIBRAW_RAWOPTIONS_CAMERAWB_FALLBACK_TO_DAYLIGHT;
    if (!data.idata.dng_version || data.color.cam_mul[0] > 0.00001f) return;

    TIFF tiff{file};
    if (!tiff.valid()) return;
    tiff.little = file[0] == 'I';
    double white[2] = {0, 0};
    tiff.walk([&](const TIFF::Entry &entry) {
        if (entry.tag != kAsShotWhiteXY || entry.type != 5 || entry.count != 2) return;
        for (int i = 0; i < 2; ++i) {
            const uint32_t den = tiff.u32(entry.value + 8 * i + 4);
            white[i] = den ? double(tiff.u32(entry.value + 8 * i)) / den : 0;
        }
    });
    const double x = white[0], y = white[1];
    if (!(x > 0 && y > 0 && x + y < 1)) return;

    // XYZtoCamera at the white's temperature, as the DNG specification builds it (and as
    // RawDecode.cpp's dngColour does): AnalogBalance . CameraCalibration . ColorMatrix, the two
    // calibrations blended in inverse temperature.
    const auto &one = data.color.dng_color[0], &two = data.color.dng_color[1];
    auto colour = [](const float m[4][3]) { return Matrix{m[0][0], m[0][1], m[0][2], m[1][0], m[1][1], m[1][2], m[2][0], m[2][1], m[2][2]}; };
    auto calibration = [](const float m[4][4]) {
        Matrix c{m[0][0], m[0][1], m[0][2], m[1][0], m[1][1], m[1][2], m[2][0], m[2][1], m[2][2]};
        return c[0] > 0 && c[4] > 0 && c[8] > 0 ? c : Matrix{1, 0, 0, 0, 1, 0, 0, 0, 1};
    };
    auto usable = [](const Matrix &m) { return std::fabs(m[0]) + std::fabs(m[4]) + std::fabs(m[8]) > 0; };
    Matrix cm1 = colour(one.colormatrix), cm2 = colour(two.colormatrix);
    Matrix cc1 = calibration(one.calibration), cc2 = calibration(two.calibration);
    double k1 = illuminantKelvin(one.illuminant), k2 = illuminantKelvin(two.illuminant);
    if (!usable(cm1) && !usable(cm2)) return;
    if (!usable(cm2) || k2 <= 0) { cm2 = cm1; cc2 = cc1; k2 = k1; }
    if (!usable(cm1) || k1 <= 0) { cm1 = cm2; cc1 = cc2; k1 = k2; }
    if (k1 > k2) { std::swap(cm1, cm2); std::swap(cc1, cc2); std::swap(k1, k2); }
    const double n = (x - 0.3320) / (0.1858 - y);
    const double kelvin = std::clamp(449 * n * n * n + 3525 * n * n + 6823.3 * n + 5520.33, 1500.0, 50000.0);
    const double w = k1 == k2 || kelvin <= k1 ? 1 : kelvin >= k2 ? 0 : (1 / kelvin - 1 / k2) / (1 / k1 - 1 / k2);
    Matrix ab{1, 0, 0, 0, 1, 0, 0, 0, 1};
    for (int c = 0; c < 3; ++c)
        if (data.color.dng_levels.analogbalance[c] > 0) ab[c * 4] = data.color.dng_levels.analogbalance[c];
    Matrix cm, cc;
    for (int i = 0; i < 9; ++i) {
        cm[i] = w * cm1[i] + (1 - w) * cm2[i];
        cc[i] = w * cc1[i] + (1 - w) * cc2[i];
    }
    const Matrix cameraFromXYZ = multiply(ab, multiply(cc, cm));
    const double xyz[3] = {x / y, 1, (1 - x - y) / y};
    double neutral[3];
    for (int r = 0; r < 3; ++r)
        neutral[r] = cameraFromXYZ[r * 3] * xyz[0] + cameraFromXYZ[r * 3 + 1] * xyz[1] + cameraFromXYZ[r * 3 + 2] * xyz[2];
    if (!(neutral[0] > 0 && neutral[1] > 0 && neutral[2] > 0)) return;
    for (int c = 0; c < 3; ++c) data.color.cam_mul[c] = float(neutral[1] / neutral[c]);
    data.color.cam_mul[3] = data.color.cam_mul[1];
}

void applyGainMaps(LibRaw &raw) {
    auto &data = raw.imgdata;
    if (!data.idata.dng_version || !data.rawdata.raw_image || data.idata.filters < 1000) return;
    const auto &sizes = data.sizes;
    const uint32_t height = sizes.height, width = sizes.width, top = sizes.top_margin, left = sizes.left_margin;
    const size_t pitch = sizes.raw_pitch / 2;
    const auto &color = data.color;
    const float white = float(color.maximum);
    auto black = [&](uint32_t row, uint32_t column, int c) {
        float level = float(color.black) + float(color.cblack[c]);
        if (color.cblack[4] && color.cblack[5])
            level += float(color.cblack[6 + (row % color.cblack[4]) * color.cblack[5] + column % color.cblack[5]]);
        return level;
    };
    for (int list : {2, 3}) {
        const auto &opcodes = color.dng_levels.rawopcodes[list - 1];
        if (!opcodes.data || !opcodes.len) continue;
        for (const GainMap &map : parseGainMaps(static_cast<const uint8_t *>(opcodes.data), opcodes.len)) {
            const uint32_t bottom = std::min(map.bottom, height), right = std::min(map.right, width);
            for (uint32_t row = map.top; row < bottom; row += map.rowPitch) {
                const double v = double(row) / height;
                uint16_t *line = data.rawdata.raw_image + size_t(row + top) * pitch + left;
                for (uint32_t column = map.left; column < right; column += map.colPitch) {
                    // OpcodeList2 works on the one-plane mosaic; OpcodeList3's planes are the
                    // developed image's colours, so a site takes its own colour's plane.
                    int c = raw.COLOR(int(row), int(column));
                    if (c == 3) c = 1;
                    uint32_t plane = 0;
                    if (list == 3) {
                        if (uint32_t(c) < map.plane || uint32_t(c) >= map.plane + map.planes) continue;
                        plane = uint32_t(c) - map.plane;
                    }
                    const float b = black(row + top, column + left, c);
                    const float value = line[column];
                    const float gained = b + (value - b) * map.at(v, double(column) / width, plane);
                    line[column] = uint16_t(std::clamp(gained, 0.0f, std::max(white, value)) + 0.5f);
                }
            }
        }
    }
}

void reconstructHighlights(float *rgb, uint32_t width, uint32_t height, const float clip[3]) {
    const size_t count = size_t(width) * height;
    if (!count) return;
    // A channel at 98% of its clip level is taken as clipped: demosaicing pulls clipped photosites
    // slightly under the level they stopped at.
    float limit[3];
    for (int c = 0; c < 3; ++c) limit[c] = 0.98f * clip[c];
    std::vector<uint8_t> clipped(count, 0);
    bool any = false;
    for (size_t p = 0; p < count; ++p)
        for (int c = 0; c < 3; ++c)
            if (rgb[p * 3 + c] >= limit[c]) { clipped[p] |= uint8_t(1 << c); any = true; }
    if (!any) return;

    // Each channel's colour relative to the other two ("opposed"), measured on unclipped pixels
    // within a few pixels of where that channel clipped: the light just short of the clip.
    constexpr int radius = 4;
    double channelSum[3] = {0, 0, 0}, opposedSum[3] = {0, 0, 0};
    for (int c = 0; c < 3; ++c) {
        std::vector<uint8_t> near(count, 0), rows(count, 0);
        for (uint32_t y = 0; y < height; ++y) {
            int last = -radius - 1;
            for (uint32_t x = 0; x < width; ++x)
                if (clipped[size_t(y) * width + x] & (1 << c)) last = int(x);
                else if (int(x) - last <= radius) rows[size_t(y) * width + x] = 1;
            last = int(width) + radius + 1;
            for (int x = int(width) - 1; x >= 0; --x)
                if (clipped[size_t(y) * width + x] & (1 << c)) last = x;
                else if (last - x <= radius) rows[size_t(y) * width + x] = 1;
        }
        for (uint32_t x = 0; x < width; ++x) {
            int last = -radius - 1;
            for (uint32_t y = 0; y < height; ++y)
                if (rows[size_t(y) * width + x] || (clipped[size_t(y) * width + x] & (1 << c))) last = int(y);
                else if (int(y) - last <= radius) near[size_t(y) * width + x] = 1;
            last = int(height) + radius + 1;
            for (int y = int(height) - 1; y >= 0; --y)
                if (rows[size_t(y) * width + x] || (clipped[size_t(y) * width + x] & (1 << c))) last = y;
                else if (last - y <= radius) near[size_t(y) * width + x] = 1;
        }
        for (size_t p = 0; p < count; ++p) {
            if (clipped[p] || !(rows[p] || near[p])) continue;
            const float *px = rgb + p * 3;
            channelSum[c] += px[c];
            opposedSum[c] += 0.5 * (px[(c + 1) % 3] + px[(c + 2) % 3]);
        }
    }

    for (size_t p = 0; p < count; ++p) {
        if (!clipped[p]) continue;
        float *px = rgb + p * 3;
        const float source[3] = {px[0], px[1], px[2]};
        for (int c = 0; c < 3; ++c) {
            if (!(clipped[p] & (1 << c)) || !(opposedSum[c] > 0) || !(channelSum[c] > 0)) continue;
            const float ratio = float(channelSum[c] / opposedSum[c]);
            const float opposed = 0.5f * (source[(c + 1) % 3] + source[(c + 2) % 3]);
            px[c] = std::max(source[c], opposed * ratio);
        }
    }
}

} // namespace immich_fixes
#endif
