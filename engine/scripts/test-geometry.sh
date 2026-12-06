#!/bin/bash
# The geometry stage (Immich/Geometry.h, GeometryHost.cpp) against its second implementation
# (engine/test/geometry: reference.mjs, cases.mjs), compiled from source by Halide's JIT in the linux
# image: whole frames, and rectangles from only the part of the photograph they read.
#
#   engine/scripts/test-geometry.sh               # the cases
#   engine/scripts/test-geometry.sh --mutations   # also: each mutation below must fail them
set -euo pipefail
ENGINE="$(cd "$(dirname "$0")/.." && pwd -P)"
node "$ENGINE/test/geometry/cases.mjs" "$ENGINE/build/geometry-cases"
exec "$ENGINE/scripts/docker.sh" linux bash -euo pipefail -c '
  OUT=/engine/build/geometry-test
  CASES=/engine/build/geometry-cases
  rm -rf "$OUT" && mkdir -p "$OUT"
  build() {  # build SOURCE_TREE BINARY
    clang++ -std=c++17 -O1 -ffp-contract=off -DFOTUFILM_HALIDE_ENABLED -I"$1" -I"$1/include" -I/opt/halide/include \
      /engine/test/host/geometry_test.cpp "$1/Immich/GeometryHost.cpp" -L/opt/halide/lib -lHalide \
      -Wl,-rpath,/opt/halide/lib -o "$2"
  }
  SOURCE=/engine/fotufilm/Sources/FotufilmHalide
  build "$SOURCE" "$OUT/geometry_test"
  "$OUT/geometry_test" "$CASES"
  [[ "${1:-}" == --mutations ]] || exit 0
  survived=0
  while IFS="|" read -r label file expression; do
    [[ -n "$label" ]] || continue
    rm -rf "$OUT/mutant" && cp -R "$SOURCE" "$OUT/mutant"
    sed -e "$expression" "$SOURCE/$file" > "$OUT/mutant/$file"
    if cmp -s "$SOURCE/$file" "$OUT/mutant/$file"; then
      echo "MUTATION NOT APPLIED: $label"; survived=$((survived + 1)); continue
    fi
    build "$OUT/mutant" "$OUT/mutant_test"
    if "$OUT/mutant_test" "$CASES" > "$OUT/mutant.log" 2>&1; then
      echo "SURVIVED: $label"; survived=$((survived + 1))
    else
      echo "killed: $label ($(grep -c "^FAIL" "$OUT/mutant.log") cases fail)"
    fi
  done <<MUTATIONS
output pixel corner, not centre|Immich/Geometry.h|s/Expr u = Halide::cast<float>(x + origin_x) + 0.5f/Expr u = Halide::cast<float>(x + origin_x)/
input pixel centre ignored|Immich/Geometry.h|s/\* v(kInputScale) - 0.5f;/* v(kInputScale);/g
lens ratio for the wrong channel|Immich/Geometry.h|s/channel == 0, entry(0), channel == 1, entry(1), entry(2)/channel == 0, entry(2), channel == 1, entry(1), entry(0)/
table read one sample late|Immich/Geometry.h|s/return table(k, low) + t \* (table(k, low + 1) - table(k, low));/return table(k, low + 1);/
vignetting gain ignored|Immich/Geometry.h|s/Expr gain = Halide::select(on, entry(3), 1.0f);/Expr gain = 1.0f;/
manual vignette the wrong way|Immich/Geometry.h|s/Expr vignette = 1.0f + v(kVignetteAmount)/Expr vignette = 1.0f - v(kVignetteAmount)/
edges wrapped, not held|Immich/Geometry.h|s/Halide::clamp(ix - 1 + i, 0, last_x) - input_x/((ix - 1 + i + last_x + 1) % (last_x + 1)) - input_x/
bilinear, not Catmull-Rom|Immich/Geometry.h|s/return std::vector<Expr>{(-s3 + 2.0f \* s2 - s) \* 0.5f, (3.0f \* s3 - 5.0f \* s2 + 2.0f) \* 0.5f,/return std::vector<Expr>{0.0f * s3, 1.0f - s + 0.0f * s2,/
input rectangle offset ignored|Immich/Geometry.h|s/Halide::clamp(iy - 1 + j, 0, last_y) - input_y, 0/Halide::clamp(iy - 1 + j, 0, last_y), 0/
MUTATIONS
  [[ $survived -eq 0 ]] || { echo "$survived mutation(s) survived"; exit 1; }
  echo "every mutation was killed"
' bash "$@"
