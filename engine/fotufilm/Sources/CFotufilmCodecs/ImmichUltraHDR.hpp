// Immich fork: not part of Fotufilm. Engine input fix 4.
#pragma once

#include <cstdint>
#include <vector>

namespace immich_fixes {

/// When `file` is an Ultra HDR JPEG, replaces `rgba` (its SDR base decoded to linear Rec. 2020,
/// before orientation) with the HDR rendition at the same mid-tone level, sets `headroom` to the
/// gain map's HDR capacity, and returns true. Returns false and leaves both alone otherwise.
bool applyUltraHDR(const std::vector<uint8_t> &file, std::vector<float> &rgba, uint32_t width,
                   uint32_t height, float &headroom);

} // namespace immich_fixes
