// Immich fork: not part of Fotufilm. A camera profile (Adobe Standard, Adobe Color) applied to a
// decoded raw, from the blob immich-render builds out of Adobe's files (engine/render/
// camera-profiles.mjs; format in engine/request/README.md). One source for both hosts: the Linux
// library applies it after decoding, the browser's raw decoder (web/engine/raw_wasm.cpp) to the
// pixels it decoded. Plain float arithmetic only, so both give the same bits.
#pragma once

#include <array>
#include <cstddef>
#include <cstdint>
#include <string>
#include <vector>

namespace immich_profile {

/// A HueSatMap or LookTable: hue x saturation x value divisions of (hue shift in degrees,
/// saturation scale, value scale), value slowest and saturation fastest (DNG 1.7.1, p. 81).
struct Table {
    uint32_t hue = 0, sat = 0, val = 0;
    bool srgb = false;         // the value axis is read sRGB-encoded (ProfileLookTableEncoding 1)
    std::vector<float> first;  // the first calibration illuminant's entries (or the only ones)
    std::vector<float> second; // the second's, for a HueSatMap; empty for a LookTable
};

/// One step of the profile, applied in order to linear ProPhoto RGB.
struct Step {
    enum Kind : uint32_t { HueSatMap = 0, LookTable = 1, Exposure = 2 } kind = Exposure;
    Table table;
    float factor = 1; // Exposure: a linear gain
};

struct Profile {
    double kelvin1 = 0, kelvin2 = 0; // the calibration illuminants' temperatures
    std::array<double, 9> colorMatrix1{}, colorMatrix2{};     // XYZ to camera
    std::array<double, 9> forwardMatrix1{}, forwardMatrix2{}; // white-balanced camera to XYZ D50
    bool forward = false;
    std::vector<Step> steps;
    std::vector<float> encode, decode; // sRGB encoding, samples over 0..1 (empty when unused)
};

/// Reads a blob. Every count and value is checked before use, so a hostile or truncated blob is
/// refused, with a reason, after work bounded by its length.
bool parse(const uint8_t *blob, size_t length, Profile &profile, std::string &error);

/// The profile resolved for one decoded original: scene to ProPhoto, the steps with their tables
/// interpolated to the original's white, ProPhoto back to scene.
struct Resolved {
    std::array<float, 9> toProPhoto{}, fromProPhoto{};
    std::vector<Step> steps; // HueSatMaps reduced to their first entries
    std::vector<float> encode, decode;
    double kelvin = 0, weight = 0; // the white's temperature and the first illuminant's weight
};

/// `cameraMatrix`: the decode's white-balanced camera RGB to linear Rec. 2020 (ffc_image
/// camera_matrix). `neutral`: the camera neutral in the profile's ColorMatrix space
/// (ffc_image camera_neutral).
bool resolve(const Profile &profile, const float cameraMatrix[9], const float neutral[3],
             Resolved &resolved, std::string &error);

/// Applies it to `count` pixels of linear Rec. 2020, `stride` floats apart (3 or 4), in place.
void apply(const Resolved &resolved, float *pixels, size_t count, uint32_t stride);

} // namespace immich_profile
