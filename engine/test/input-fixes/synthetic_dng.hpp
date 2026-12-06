// Synthetic uncompressed DNGs for the input-fix tests: every pixel comes from a function the test
// gives, so the expected decode is known exactly. No camera's photograph or calibration is used.
#pragma once

#include <algorithm>
#include <cmath>
#include <cstring>
#include <cstdint>
#include <cstdio>
#include <functional>
#include <string>
#include <vector>

namespace synthetic {

enum Type : uint16_t { BYTE = 1, ASCII = 2, SHORT = 3, LONG = 4, RATIONAL = 5, UNDEFINED = 7, SRATIONAL = 10 };

struct Tag {
    uint16_t id;
    Type type;
    std::vector<double> numbers;   // for numeric types
    std::vector<uint8_t> bytes;    // for ASCII and UNDEFINED
};

inline Tag numbers(uint16_t id, Type type, std::vector<double> values) { return {id, type, std::move(values), {}}; }
inline Tag bytes(uint16_t id, std::vector<uint8_t> values) { return {id, UNDEFINED, {}, std::move(values)}; }

// A row-major 3x3 matrix.
using Matrix = std::vector<double>;

// XYZ (D65 white) to linear sRGB: a camera whose channels are linear sRGB has this ColorMatrix.
inline const Matrix xyzToSRGB = {3.2404542, -1.5371385, -0.4985314, -0.969266, 1.8760108, 0.041556,
                                 0.0556434, -0.2040259, 1.0572252};

struct DNG {
    uint32_t width = 64, height = 48;
    bool mosaic = true;                          // RGGB CFA, else LinearRaw with three samples
    std::vector<double> asShotNeutral = {1, 1, 1}; // empty: no AsShotNeutral tag
    std::vector<double> asShotWhiteXY;            // empty: no AsShotWhiteXY tag
    Matrix colorMatrix = xyzToSRGB;
    Matrix forwardMatrix;                         // empty: no ForwardMatrix1
    uint16_t illuminant = 21;                     // D65
    std::vector<uint8_t> opcodeList2, opcodeList3;
    uint32_t black = 512, white = 65535;
    std::string make = "Immich", model = "Synthetic";
    uint32_t orientation = 1;  // EXIF Orientation (tag 274)
    // Camera-RGB signal for a pixel's channel, as a fraction of the range above black; clipped
    // at the white level.
    std::function<double(uint32_t x, uint32_t y, int channel)> signal =
        [](uint32_t, uint32_t, int) { return 0.18; };

    std::vector<uint8_t> encode() const {
        const uint16_t channels = mosaic ? 1 : 3;
        const uint32_t dataBytes = width * height * channels * 2;
        std::vector<Tag> tags = {
            numbers(254, LONG, {0}), numbers(256, LONG, {double(width)}),
            numbers(257, LONG, {double(height)}),
            numbers(258, SHORT, std::vector<double>(channels, 16)), numbers(259, SHORT, {1}),
            numbers(262, SHORT, {mosaic ? 32803.0 : 34892.0}), text(271, make),
            text(272, model), numbers(273, LONG, {0}), numbers(274, SHORT, {double(orientation)}),
            numbers(277, SHORT, {double(channels)}), numbers(278, LONG, {double(height)}),
            numbers(279, LONG, {double(dataBytes)}), numbers(284, SHORT, {1}),
            numbers(50706, BYTE, {1, 4, 0, 0}), numbers(50707, BYTE, {1, 1, 0, 0}),
            text(50708, "Immich Synthetic"), numbers(50714, LONG, {double(black)}),
            numbers(50717, LONG, {double(white)}), numbers(50721, SRATIONAL, colorMatrix),
            numbers(50778, SHORT, {double(illuminant)}),
        };
        if (mosaic) {
            tags.push_back(numbers(33421, SHORT, {2, 2}));
            tags.push_back(numbers(33422, BYTE, {0, 1, 1, 2}));
        }
        if (!asShotNeutral.empty()) tags.push_back(numbers(50728, RATIONAL, asShotNeutral));
        if (!asShotWhiteXY.empty()) tags.push_back(numbers(50729, RATIONAL, asShotWhiteXY));
        if (!forwardMatrix.empty()) tags.push_back(numbers(50964, SRATIONAL, forwardMatrix));
        if (!opcodeList2.empty()) tags.push_back(bytes(51009, opcodeList2));
        if (!opcodeList3.empty()) tags.push_back(bytes(51022, opcodeList3));
        std::sort(tags.begin(), tags.end(), [](const Tag &a, const Tag &b) { return a.id < b.id; });

        std::vector<uint8_t> out(8, 0);
        out[0] = out[1] = 'I';
        out[2] = 42;
        out[4] = 8;
        const size_t ifdSize = 2 + tags.size() * 12 + 4;
        size_t next = 8 + ifdSize;
        struct Placed { size_t count, length, offset; };
        std::vector<Placed> placed;
        for (const auto &tag : tags) {
            const size_t count = tag.type == ASCII || tag.type == UNDEFINED ? tag.bytes.size() : tag.numbers.size();
            const size_t length = count * size(tag.type);
            size_t offset = 0;
            if (length > 4) { offset = next; next += (length + 3) & ~size_t(3); }
            placed.push_back({count, length, offset});
        }
        const size_t dataOffset = next;
        out.resize(dataOffset + dataBytes, 0);
        put16(out, 8, uint16_t(tags.size()));
        for (size_t i = 0; i < tags.size(); ++i) {
            const auto &tag = tags[i];
            const size_t at = 10 + i * 12;
            put16(out, at, tag.id);
            put16(out, at + 2, tag.type);
            put32(out, at + 4, uint32_t(placed[i].count));
            size_t dest = placed[i].offset ? placed[i].offset : at + 8;
            if (placed[i].offset) put32(out, at + 8, uint32_t(placed[i].offset));
            if (tag.type == ASCII || tag.type == UNDEFINED) {
                std::copy(tag.bytes.begin(), tag.bytes.end(), out.begin() + dest);
                continue;
            }
            for (size_t j = 0; j < tag.numbers.size(); ++j) {
                const double value = tag.id == 273 ? double(dataOffset) : tag.numbers[j];
                const size_t p = dest + j * size(tag.type);
                switch (tag.type) {
                case BYTE: out[p] = uint8_t(value); break;
                case SHORT: put16(out, p, uint16_t(value)); break;
                case LONG: put32(out, p, uint32_t(value)); break;
                default:
                    put32(out, p, uint32_t(int32_t(std::lround(value * 1000000))));
                    put32(out, p + 4, 1000000);
                }
            }
        }
        for (uint32_t y = 0; y < height; ++y)
            for (uint32_t x = 0; x < width; ++x)
                for (uint16_t s = 0; s < channels; ++s) {
                    const int site = (y % 2) * 2 + (x % 2);
                    const int channel = !mosaic ? s : site == 0 ? 0 : site == 3 ? 2 : 1;
                    const double level = black + signal(x, y, channel) * (white - black);
                    const double clipped = std::max<double>(black, std::min<double>(white, std::round(level)));
                    put16(out, dataOffset + ((size_t(y) * width + x) * channels + s) * 2, uint16_t(clipped));
                }
        return out;
    }

    void write(const std::string &path) const {
        const auto data = encode();
        FILE *file = std::fopen(path.c_str(), "wb");
        if (!file || std::fwrite(data.data(), 1, data.size(), file) != data.size()) std::abort();
        std::fclose(file);
    }

private:
    static Tag text(uint16_t id, const std::string &value) {
        Tag tag{id, ASCII, {}, std::vector<uint8_t>(value.begin(), value.end())};
        tag.bytes.push_back(0);
        return tag;
    }
    static size_t size(Type type) {
        switch (type) {
        case SHORT: return 2;
        case LONG: return 4;
        case RATIONAL: case SRATIONAL: return 8;
        default: return 1;
        }
    }
    static void put16(std::vector<uint8_t> &out, size_t at, uint16_t v) { out[at] = v & 0xff; out[at + 1] = v >> 8; }
    static void put32(std::vector<uint8_t> &out, size_t at, uint32_t v) {
        for (int i = 0; i < 4; ++i) out[at + i] = (v >> (8 * i)) & 0xff;
    }
};

// A DNG opcode list (big-endian, DNG 1.7.1 chapter 7) holding GainMap opcodes (ID 9) with one
// map plane over the whole image: `gains` is rows x columns of map points, spread evenly from
// the image's top-left to its bottom-right corner.
inline std::vector<uint8_t> gainMapOpcodes(uint32_t width, uint32_t height,
                                           const std::vector<std::vector<double>> &gains) {
    std::vector<uint8_t> out;
    auto u32 = [&](uint32_t v) { for (int i = 3; i >= 0; --i) out.push_back((v >> (8 * i)) & 0xff); };
    auto f64 = [&](double v) { uint64_t b; std::memcpy(&b, &v, 8); for (int i = 7; i >= 0; --i) out.push_back((b >> (8 * i)) & 0xff); };
    auto f32 = [&](float v) { uint32_t b; std::memcpy(&b, &v, 4); u32(b); };
    const uint32_t rows = uint32_t(gains.size()), columns = uint32_t(gains[0].size());
    u32(1);                       // opcode count
    u32(9);                       // GainMap
    u32(0x01030000);              // DNG 1.3
    u32(0);                       // flags: not optional
    u32(uint32_t(76 + rows * columns * 4));
    u32(0); u32(0); u32(height); u32(width);   // Top, Left, Bottom, Right
    u32(0); u32(3); u32(1); u32(1);            // Plane, Planes, RowPitch, ColPitch
    u32(rows); u32(columns);
    f64(rows > 1 ? 1.0 / (rows - 1) : 1); f64(columns > 1 ? 1.0 / (columns - 1) : 1);
    f64(0); f64(0);                            // MapOriginV, MapOriginH
    u32(1);                                    // MapPlanes
    for (const auto &row : gains) for (double gain : row) f32(float(gain));
    return out;
}

// An opcode list with one WarpRectilinear opcode (ID 1, DNG 1.7.1 p. 106): one plane, radial
// coefficients kr0..kr3, no tangential terms, and the optical centre (relative to the image).
inline std::vector<uint8_t> warpOpcodes(const double kr[4], double cx, double cy) {
    std::vector<uint8_t> out;
    auto u32 = [&](uint32_t v) { for (int i = 3; i >= 0; --i) out.push_back((v >> (8 * i)) & 0xff); };
    auto f64 = [&](double v) { uint64_t b; std::memcpy(&b, &v, 8); for (int i = 7; i >= 0; --i) out.push_back((b >> (8 * i)) & 0xff); };
    u32(1); u32(1); u32(0x01030000); u32(0); u32(4 + 8 * 8);
    u32(1);
    for (int i = 0; i < 4; ++i) f64(kr[i]);
    f64(0); f64(0);
    f64(cx); f64(cy);
    return out;
}

} // namespace synthetic
