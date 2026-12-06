#!/bin/bash
# The browser's raw decoder (web/public/raw/decoder.{mjs,wasm}), inside the wasm image. Unlike
# Fotufilm's tools/build-raw-wasm.sh, it links the native portable decoder (RawDecode.cpp and the
# Immich fixes) beside LibRaw, so a photograph develops in the browser as on the Linux host.
# LibRaw 0.22.2 is taken under the LGPL-2.1, and its LGPL text ships beside the decoder.
set -euo pipefail
source /opt/emsdk/emsdk_env.sh >/dev/null 2>&1
cd /engine/fotufilm
OUT=web/public/raw
CODECS=Sources/CFotufilmCodecs
mkdir -p "$OUT"
"$FOTUFILM_CLI" --dump-web-camera-profiles "$OUT/camera-profiles.json"
cp Sources/FotufilmCore/CameraProfiles/LICENSE "$OUT/CAMERA-PROFILES-LICENSE.txt"
# The photo decoder rides along: Codecs.cpp's JPEG path, with the pinned libjpeg-turbo and the
# libultrahdr tools/build-hdr-wasm.sh built against it (build.sh runs that first).
UHDR=build/ultrahdr
# A 1 MB stack: the native codecs assume a thread's megabytes (Colour.cpp's readFile alone keeps a
# 64 KB buffer), and Emscripten's default of 64 KB overflows on a JPEG.
em++ -O3 -std=c++17 -fexceptions -DFFC_PORTABLE_CODECS=1 \
  -I/opt/wasm/jpeg/include -I/opt/wasm/libraw/include -I/opt/wasm/lcms2/include \
  -I"$CODECS/include" -I"$CODECS" -I"$UHDR/libultrahdr-2.0.2" \
  web/engine/raw_wasm.cpp /engine/web/wasm/photo_stubs.cpp \
  "$CODECS"/{RawDecode,Colour,Exif,ImageMemory,ImmichRawFixes,Codecs,DecodeJPEG,ImmichUltraHDR,ImmichCameraProfile}.cpp \
  /opt/wasm/libraw/lib/libraw.a /opt/wasm/lcms2/lib/liblcms2.a "$UHDR/wasm/libuhdr.a" \
  /opt/wasm/jpeg/lib/libjpeg.a \
  -sUSE_ZLIB=1 -sALLOW_MEMORY_GROWTH=1 -sMAXIMUM_MEMORY=4GB -sSTACK_SIZE=1MB \
  -sINITIAL_MEMORY=32MB -sMODULARIZE=1 -sEXPORT_ES6=1 -sENVIRONMENT=worker \
  -sEXPORTED_FUNCTIONS=_raw_open,_raw_open_negative,_raw_open_exposure,_raw_unpack,_raw_process,_raw_width,_raw_height,_raw_colors,_raw_make,_raw_model,_raw_lens_model,_raw_lens_make,_raw_focal_length,_raw_aperture,_raw_camera_channels,_raw_camera_wb,_raw_camera_to_xyz,_raw_scene_scale,_raw_as_shot_x,_raw_as_shot_y,_raw_orientation,_photo_orientation,_raw_float,_raw_pixels,_raw_close,_raw_error,_raw_dng_colour,_raw_camera_matrix,_raw_camera_neutral,_ffc_camera_profile_apply,_photo_decode,_photo_pixels,_photo_width,_photo_height,_photo_headroom,_photo_close,_malloc,_free \
  -sEXPORTED_RUNTIME_METHODS=HEAPU8,HEAPU16,HEAPF32,UTF8ToString \
  -o "$OUT/decoder.mjs"
cp /opt/wasm/libraw/COPYRIGHT "$OUT/LIBRAW-COPYRIGHT.txt"
cp /opt/wasm/libraw/LICENSE.LGPL "$OUT/LIBRAW-LICENSE.LGPL.txt"
cp /opt/wasm/lcms2/LICENSE "$OUT/LCMS2-LICENSE.txt"
cp /opt/wasm/jpeg/LICENSE.md "$OUT/LIBJPEG-TURBO-LICENSE.md"
cp "$UHDR/libultrahdr-2.0.2/LICENSE" "$OUT/ULTRAHDR-LICENSE.txt"
python3 - "$(em-config CACHE)/ports" "$OUT" <<'PY'
from pathlib import Path
import sys
ports, output = map(Path, sys.argv[1:])
for family, pattern in [('zlib', 'zlib/*/LICENSE')]:
    notices = sorted(ports.glob(pattern))
    if not notices:
        raise SystemExit(f'Missing {family} licence notice in Emscripten cache')
    for source in notices:
        (output / f'{source.parent.name}-LICENSE.txt').write_bytes(source.read_bytes())
PY
# Both JPEG-reading decoders must carry the pinned libjpeg-turbo (/opt/wasm/jpeg), not
# Emscripten's IJG libjpeg port. The optimiser drops its version string; its copyright line, whose
# years are 3.0's, stays.
for decoder in "$OUT/decoder.wasm" web/public/hdr/decoder.wasm; do
  if ! grep -aq "Copyright (C) 1991-2024 The libjpeg-turbo Project" "$decoder"; then
    echo "$decoder does not carry libjpeg-turbo 3.0 (/opt/wasm/jpeg)" >&2
    exit 1
  fi
done
echo "Wrote $OUT/decoder.{mjs,wasm}."
