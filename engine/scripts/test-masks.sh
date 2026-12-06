#!/bin/bash
# Immich/Masks.h against the edit model's definition of a mask's weight (engine/test/masks/cases.mjs
# takes every expected number from packages/edit-model/src/masks.ts), compiled in the linux image.
#
#   engine/scripts/test-masks.sh               # the cases
#   engine/scripts/test-masks.sh --mutations   # also: each mutation below must fail them
#
# Where this branch has no packages/edit-model/src/masks.ts yet, point IMMICH_EDIT_MODEL_SRC at a
# directory holding masks.ts and mask-frame.ts.
set -euo pipefail
ENGINE="$(cd "$(dirname "$0")/.." && pwd -P)"
node "$ENGINE/test/masks/cases.mjs" "$ENGINE/build/masks-cases"
exec "$ENGINE/scripts/docker.sh" linux bash -euo pipefail -c '
  OUT=/engine/build/masks-test
  CASES=/engine/build/masks-cases
  rm -rf "$OUT" && mkdir -p "$OUT"
  build() {  # build SOURCE_TREE BINARY
    clang++ -std=c++17 -O2 -ffp-contract=off -I"$1" /engine/test/host/masks_test.cpp -o "$2"
  }
  SOURCE=/engine/fotufilm/Sources/FotufilmHalide
  build "$SOURCE" "$OUT/masks_test"
  "$OUT/masks_test" "$CASES"
  [[ "${1:-}" == --mutations ]] || exit 0
  # Each line: a label and a sed expression (# as its delimiter) that breaks one part of Masks.h.
  survived=0
  while IFS="|" read -r label expression; do
    [[ -n "$label" ]] || continue
    rm -rf "$OUT/mutant" && cp -R "$SOURCE" "$OUT/mutant"
    sed -e "$expression" "$SOURCE/Immich/Masks.h" > "$OUT/mutant/Immich/Masks.h"
    if cmp -s "$SOURCE/Immich/Masks.h" "$OUT/mutant/Immich/Masks.h"; then
      echo "MUTATION NOT APPLIED: $label"; survived=$((survived + 1)); continue
    fi
    build "$OUT/mutant" "$OUT/mutant_test"
    if "$OUT/mutant_test" "$CASES" > "$OUT/mutant.log" 2>&1; then
      echo "SURVIVED: $label"; survived=$((survived + 1))
    else
      echo "killed: $label ($(grep -c "^FAIL" "$OUT/mutant.log") cases fail)"
    fi
  done <<MUTATIONS
fall-off linear, not a smoothstep|s#return x \* x \* (3 - 2 \* x);#return x;#
subtract takes the weight away instead of scaling|s#return selected \* (1 - weight);#return std::max(0.0, selected - weight);#
intersect as the lesser|s#return selected \* weight;#return std::min(selected, weight);#
the first component keeps its own operation|s#const int op = c == 0 ? kMaskAdd : comp.op;#const int op = comp.op;#
invert ignored|s#comp.invert ? 1 - own\[i\] : own\[i\]#own[i]#
brush radius by the shorter edge|s#radius = (stroke.size / 100 \* 0.25) \* std::max(width, height);#radius = (stroke.size / 100 * 0.25) * std::min(width, height);#
path through its points in straight lines|s#path_.push_back(u \* u \* fx + 2 \* u \* t \* cx + t \* t \* tx);#path_.push_back(u * fx + t * tx);#
the last curve stops short of the last point|s#const bool last = i == n - 2;#const bool last = false;#
flow ignored|s#const double rate = flow / 100 \* coverage;#const double rate = coverage;#
density does not cap|s#const double d = density / 100;#const double d = 1;#
the eraser goes to nothing, not 1 - density|s#const double floor = 1 - d;#const double floor = 0;#
the feathered share halved|s#core = radius \* (1 - stroke.feather / 100);#core = radius * (1 - stroke.feather / 200);#
a box skipped while still within reach|s#> std::min(best, radius)) continue;#> std::min(best, radius) / 2) continue;#
a cell misses the boxes within the radius of it|s#(box.x0 - radius - x0)#(box.x0 - x0)#
a stroke reaches fewer pixels than it covers|s#left = clampi(std::floor(fx0) - 1 - x, 0, w);#left = clampi(std::floor(fx0) + 3 - x, 0, w);#
pixel corners, not centres|s#(x + 0.5) / frame_width_#x / frame_width_#
radial turned the other way|s#(dx \* g\[4\] + dy \* g\[5\]) / rx, v = (-dx \* g\[5\] + dy \* g\[4\]) / ry#(dx * g[4] - dy * g[5]) / rx, v = (dx * g[5] + dy * g[4]) / ry#
radial feather halved|s#core = 1 - g\[6\] / 100#core = 1 - g[6] / 200#
linear fades the wrong way|s#weight = length == 0 ? 0 : 1 - smoothstep#weight = length == 0 ? 0 : smoothstep#
a turned photograph not swapped when the crop is off|s#width_ = set.turned ? frame_height_ : frame_width_;#width_ = frame_width_;#
MUTATIONS
  [[ $survived -eq 0 ]] || { echo "$survived mutation(s) survived"; exit 1; }
  echo "every mutation was killed"
' bash "$@"
