// Immich fork: not part of Fotufilm. The browser's photo decoder (engine/scripts/wasm/build-raw.sh)
// compiles Fotufilm's Codecs.cpp for its JPEG path (ffc_decode: libjpeg-turbo, the colour
// profile, the Ultra HDR gain map, the orientation), so a JPEG reaches the browser's engine as it
// reaches the Linux host's. The formats the browser decodes elsewhere are refused here.
#include "Codecs.hpp"

namespace ffc {
Raster decodePNG(const std::string &, ffc_capture &) { throw Failure("PNG is decoded by the browser."); }
Raster decodeTIFF(const std::string &, ffc_capture &) { throw Failure("TIFF is decoded by the browser."); }
Raster decodeEXR(const std::string &, ffc_capture &) { throw Failure("EXR is decoded by the browser."); }
Raster decodeHEIF(const std::string &, ffc_capture &) { throw Failure("HEIF is decoded by the browser."); }
}
