#!/bin/bash
# Engine input fixes 1, 2, 4, 5 and 6: builds the portable codecs with the test in the codecs
# image and runs it against synthetic files and the originals in the fixtures directory.
set -euo pipefail
ENGINE="$(cd "$(dirname "$0")/.." && pwd -P)"
node "$ENGINE/scripts/fixtures.mjs" check --originals-only
exec "$ENGINE/scripts/docker.sh" codecs bash -euo pipefail -c '
  OUT=/engine/build/input-fixes
  rm -rf "$OUT" && mkdir -p "$OUT/scratch"
  CODECS=fotufilm/Sources/CFotufilmCodecs
  clang++ -std=c++17 -O1 -g -fsanitize=address,undefined -fno-omit-frame-pointer \
    -DFFC_PORTABLE_CODECS=1 -I$CODECS/include -I$CODECS -I/usr/include/OpenEXR -I/usr/include/Imath \
    $CODECS/*.cpp test/input-fixes/input_fixes_test.cpp \
    -lraw_r -llcms2 -ljpeg -lpng -ltiff -lheif -lOpenEXR -lImath -luhdr -pthread \
    -Wl,--exclude-libs,libjpeg.a -o "$OUT/test"
  clang++ -std=c++17 -O2 fotufilm/tools/generate-hdr-fixture.cpp -luhdr -o "$OUT/generate-hdr-fixture"
  "$OUT/test" "$OUT/scratch" /fixtures "$OUT/generate-hdr-fixture"
'
