// Immich fork: not part of Fotufilm. See ImmichRawFixes.hpp.
#if !defined(__APPLE__) || defined(FFC_PORTABLE_CODECS)
#include "ImmichRawFixes.hpp"

namespace immich_fixes {
float GainMap::at(double, double, uint32_t) const { return 1; }
float GainMap::maxGain() const { return 1; }
std::vector<GainMap> readGainMaps(const std::vector<uint8_t> &, int) { return {}; }
std::vector<GainMap> parseGainMaps(const uint8_t *, size_t) { return {}; }
void seedAsShotWhite(LibRaw &, const std::vector<uint8_t> &) {}
void applyGainMaps(LibRaw &) {}
void reconstructHighlights(float *, uint32_t, uint32_t, const float[3]) {}
} // namespace immich_fixes
#endif
