#!/bin/bash
# Masks, compiled in the linux image: Immich/Masks.h against the edit model's definition of a mask's
# weight (engine/test/masks/cases.mjs takes every expected number from
# packages/edit-model/src/masks.ts), and the scene pass with masks (Immich/Detail.h, by Halide's JIT)
# against the stages' second implementation with those weights, whole, in tiles and in rectangles.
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
  build() {  # build SOURCE_TREE TEST BINARY
    if [[ "$2" == masks_test ]]; then
      clang++ -std=c++17 -O2 -ffp-contract=off -pthread -I"$1" /engine/test/host/masks_test.cpp -o "$3"
    else
      clang++ -std=c++17 -O1 -ffp-contract=off -DFOTUFILM_HALIDE_ENABLED -I"$1" -I"$1/include" -I/opt/halide/include \
        /engine/test/host/detail_test.cpp "$1/Immich/DetailHost.cpp" -L/opt/halide/lib -lHalide -pthread -Wl,-rpath,/opt/halide/lib -o "$3"
    fi
  }
  SOURCE=/engine/fotufilm/Sources/FotufilmHalide
  build "$SOURCE" masks_test "$OUT/masks_test"
  build "$SOURCE" detail_test "$OUT/detail_test"
  status=0
  "$OUT/masks_test" "$CASES" || status=1
  "$OUT/detail_test" "$CASES" || status=1
  [[ $status -eq 0 ]] || exit 1
  [[ "${1:-}" == --mutations ]] || exit 0
  # Each line: a label, the file (under Sources/FotufilmHalide), the test it must fail, and a sed
  # expression (# as its delimiter) that breaks one part.
  survived=0
  while IFS="|" read -r label file test expression; do
    [[ -n "$label" ]] || continue
    rm -rf "$OUT/mutant" && cp -R "$SOURCE" "$OUT/mutant"
    sed -e "$expression" "$SOURCE/$file" > "$OUT/mutant/$file"
    if cmp -s "$SOURCE/$file" "$OUT/mutant/$file"; then
      echo "MUTATION NOT APPLIED: $label"; survived=$((survived + 1)); continue
    fi
    build "$OUT/mutant" "$test" "$OUT/mutant_test"
    if "$OUT/mutant_test" "$CASES" > "$OUT/mutant.log" 2>&1; then
      echo "SURVIVED: $label"; survived=$((survived + 1))
    else
      echo "killed: $label ($(grep -c "^FAIL" "$OUT/mutant.log") cases fail)"
    fi
  done <<MUTATIONS
fall-off linear, not a smoothstep|Immich/Masks.h|masks_test|s#return x \* x \* (3 - 2 \* x);#return x;#
subtract takes the weight away instead of scaling|Immich/Masks.h|masks_test|s#return selected \* (1 - weight);#return std::max(0.0, selected - weight);#
intersect as the lesser|Immich/Masks.h|masks_test|s#return selected \* weight;#return std::min(selected, weight);#
the first component keeps its own operation|Immich/Masks.h|masks_test|s#const int op = c == 0 ? kMaskAdd : comp.op;#const int op = comp.op;#
invert ignored|Immich/Masks.h|masks_test|s#comp.invert ? 1 - own\[i\] : own\[i\]#own[i]#
brush radius by the shorter edge|Immich/Masks.h|masks_test|s#radius = (stroke.size / 100 \* 0.25) \* std::max(width, height);#radius = (stroke.size / 100 * 0.25) * std::min(width, height);#
path through its points in straight lines|Immich/Masks.h|masks_test|s#path_.push_back(u \* u \* fx + 2 \* u \* t \* cx + t \* t \* tx);#path_.push_back(u * fx + t * tx);#
the last curve stops short of the last point|Immich/Masks.h|masks_test|s#const bool last = i == n - 2;#const bool last = false;#
flow ignored|Immich/Masks.h|masks_test|s#const double rate = flow / 100 \* coverage;#const double rate = coverage;#
density does not cap|Immich/Masks.h|masks_test|s#const double d = density / 100;#const double d = 1;#
the eraser goes to nothing, not 1 - density|Immich/Masks.h|masks_test|s#const double floor = 1 - d;#const double floor = 0;#
the feathered share halved|Immich/Masks.h|masks_test|s#core = radius \* (1 - stroke.feather / 100);#core = radius * (1 - stroke.feather / 200);#
a box skipped while still within reach|Immich/Masks.h|masks_test|s#candidate->first > std::min(best, radius)) break;#candidate->first > std::min(best, radius) / 2) break;#
a cell misses the boxes within the radius of it|Immich/Masks.h|masks_test|s#(box.x0 - radius - x0)#(box.x0 - x0)#
a stroke reaches fewer pixels than it covers|Immich/Masks.h|masks_test|s#left = clampi(std::floor(fx0) - 1 - x, 0, w);#left = clampi(std::floor(fx0) + 3 - x, 0, w);#
pixel corners, not centres|Immich/Masks.h|masks_test|s#(x + 0.5) / frame_width_#x / frame_width_#
radial turned the other way|Immich/Masks.h|masks_test|s#(dx \* g\[4\] + dy \* g\[5\]) / rx, v = (-dx \* g\[5\] + dy \* g\[4\]) / ry#(dx * g[4] - dy * g[5]) / rx, v = (dx * g[5] + dy * g[4]) / ry#
radial feather halved|Immich/Masks.h|masks_test|s#core = 1 - g\[6\] / 100#core = 1 - g[6] / 200#
linear fades the wrong way|Immich/Masks.h|masks_test|s#weight = length == 0 ? 0 : 1 - smoothstep#weight = length == 0 ? 0 : smoothstep#
a turned photograph not swapped when the crop is off|Immich/Masks.h|masks_test|s#width_ = set.turned ? frame_height_ : frame_width_;#width_ = frame_width_;#
local exposure ignored|Immich/Detail.h|detail_test|s#Expr exposure_stops = amount_of(kLocalExposure);#Expr exposure_stops = 0.0f;#
white balance channels swapped|Immich/Detail.h|detail_test|s#exp2_of(amount_of(kLocalWhiteBalanceRed) + exposure_stops)#exp2_of(amount_of(kLocalWhiteBalanceBlue) + exposure_stops)#
highlights keyed to the shadows|Immich/Detail.h|detail_test|s#amount_of(kLocalHighlights) \* smoothstep(t \* (1.0f / 6.0f))#amount_of(kLocalHighlights) * smoothstep(-t * (1.0f / 6.0f))#
contrast keyed before highlights and shadows|Immich/Detail.h|detail_test|s#Expr t2 = t + tone;#Expr t2 = t;#
local tone not keyed by the global exposure|Immich/Detail.h|detail_test|s#luma(r1, g1, b1) \* exposure_gain \*#luma(r1, g1, b1) *#
saturation about the mean, not luminance|Immich/Detail.h|detail_test|s#Expr y2 = luma(r2, g2, b2);#Expr y2 = (r2 + g2 + b2) * (1.0f / 3.0f);#
a quarter turn of hue the wrong way|Immich/Detail.h|detail_test|s#quarter == 0, rc, quarter == 1, -rs,#quarter == 0, rc, quarter == 1, rs,#
hue turn loses the luminance|Immich/Detail.h|detail_test|s#Expr lift = y3 - luma(tr, tg, tb);#Expr lift = 0.0f;#
hue turn leaves the gamut|Immich/Detail.h|detail_test|s#y3 + (lr - y3) \* fit#lr#
colour swatch ignored|Immich/Detail.h|detail_test|s#Expr r5 = r4 \* Halide::max(0.0f, 1.0f + amount_of(kLocalSwatchRed));#Expr r5 = r4;#
the local stage where no mask reaches|Immich/Detail.h|detail_test|s#Expr local_on = on_local \&\& reached;#Expr local_on = on_local;#
every mask takes the values of the first|Immich/Detail.h|detail_test|s#local_values(field, m)#local_values(field, 0)#
texture at the global amount only|Immich/Detail.h|detail_test|s#Expr texture_amount = Halide::clamp(v(kTexture) + local(kLocalTexture, x, y), -2.0f, 2.0f);#Expr texture_amount = v(kTexture);#
clarity at the global amount only|Immich/Detail.h|detail_test|s#Expr clarity_amount = Halide::clamp(v(kClarity) + local(kLocalClarity, x, y), -2.0f, 2.0f);#Expr clarity_amount = v(kClarity);#
dehaze at the global amount only|Immich/Detail.h|detail_test|s#v(kDehaze) + local(kLocalDehaze, x, y)#v(kDehaze)#
no local softening|Immich/Detail.h|detail_test|s#local(kLocalSharpness, x, y), -1.0f, 2.5f#local(kLocalSharpness, x, y), 0.0f, 2.5f#
noise at the global amount only|Immich/Detail.h|detail_test|s#v(kNoiseLuminance) + local(kLocalNoise, x, y)#v(kNoiseLuminance)#
a mask does not switch texture on|Immich/DetailPlan.h|detail_test|s#plan.on_texture = v\[kTexture\] != 0 .. local(kLocalTexture);#plan.on_texture = v[kTexture] != 0;#
weights from the corner of the frame, not of the tile|Immich/DetailHost.cpp|detail_test|s#masked.raster->rasterise(rx, ry, rw, rh,#masked.raster->rasterise(0, 0, rw, rh,#
MUTATIONS
  [[ $survived -eq 0 ]] || { echo "$survived mutation(s) survived"; exit 1; }
  echo "every mutation was killed"
' bash "$@"
