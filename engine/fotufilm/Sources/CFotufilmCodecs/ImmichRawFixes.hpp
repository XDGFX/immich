// Immich fork: not part of Fotufilm. Engine input fixes 1, 2, 5 and 6 from
// docs/research/raw-and-jpeg-input-processing.md, shared by the native decoder (RawDecode.cpp)
// and the browser's (web/engine/raw_wasm.cpp, which calls RawDecode.cpp).
#pragma once

#include <cstddef>
#include <cstdint>
#include <vector>

class LibRaw;

namespace immich_fixes {

/// One DNG GainMap opcode (DNG 1.7.1 p. 115): a grid of gains over an area of one stage's image,
/// interpolated bilinearly, multiplying the planes it names.
struct GainMap {
    uint32_t top = 0, left = 0, bottom = 0, right = 0;
    uint32_t plane = 0, planes = 1, rowPitch = 1, colPitch = 1;
    uint32_t pointsV = 0, pointsH = 0;
    double spacingV = 0, spacingH = 0, originV = 0, originH = 0;
    uint32_t mapPlanes = 1;
    std::vector<float> gains; // pointsV x pointsH x mapPlanes

    /// The gain at a position relative to the whole image (0 at the top-left corner, 1 at the
    /// bottom-right), for map plane `mapPlane` (the last plane serves any beyond it).
    float at(double v, double h, uint32_t mapPlane) const;
    float maxGain() const;
};

/// The GainMap opcodes in OpcodeList1, 2 or 3 of a DNG file's bytes, from IFD0 or any sub-IFD.
/// Other opcodes are skipped. Empty for anything that is not a DNG or has no such list.
std::vector<GainMap> readGainMaps(const std::vector<uint8_t> &file, int list);

/// The GainMap opcodes in one opcode list's bytes.
std::vector<GainMap> parseGainMaps(const uint8_t *data, size_t length);

/// Fix 1. Before processing: when a DNG gives its as-shot white only as AsShotWhiteXY, seeds
/// LibRaw's camera multipliers from it (the camera neutral is XYZtoCamera . XYZ(white)), and makes
/// a file with no white at all fall back to daylight rather than to grey-world.
void seedAsShotWhite(LibRaw &raw, const std::vector<uint8_t> &file);

/// Fix 2. After unpack, before processing: applies the GainMaps of OpcodeList2 (to the mosaic, as
/// the specification orders) and of OpcodeList3 (equally to the mosaic, each site through its
/// colour's plane: a gain map is smooth, so this matches applying it after demosaic). Values are
/// clipped at the white level. Bayer sensors only; other layouts are left alone.
void applyGainMaps(LibRaw &raw);

/// Fix 5. Inpaint-opposed highlight reconstruction on white-balanced, demosaiced camera RGB in
/// float (three samples a pixel): where a channel has reached its clip level, it is rebuilt from
/// the other two plus the colour difference measured around the clipped areas. `clip` is each
/// channel's clip level in the same units.
void reconstructHighlights(float *rgb, uint32_t width, uint32_t height, const float clip[3]);

} // namespace immich_fixes
