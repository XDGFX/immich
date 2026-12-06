#!/bin/bash
# Our stages against a second implementation (engine/test/stages: reference.mjs, cases.mjs): the
# per-pixel stages in Fotufilm's kernels (Immich/Stages.h) and the scene pass (Immich/Detail.h,
# DetailPlan.h, DetailHost.cpp), each compiled from source by Halide's JIT in the linux image. Every
# stage at its default must give its input bit for bit; the scene pass must give the same bits
# whole, in small tiles in place, and in rectangles grown by its reach.
#
#   engine/scripts/test-stages.sh               # the cases
#   engine/scripts/test-stages.sh --mutations   # also: each mutation below must fail them
set -euo pipefail
ENGINE="$(cd "$(dirname "$0")/.." && pwd -P)"
node "$ENGINE/test/stages/cases.mjs" "$ENGINE/build/stages-cases"
exec "$ENGINE/scripts/docker.sh" linux bash -euo pipefail -c '
  OUT=/engine/build/stages-test
  CASES=/engine/build/stages-cases
  rm -rf "$OUT" && mkdir -p "$OUT"
  build() {  # build SOURCE_TREE TEST BINARY
    local extra=()
    [[ "$2" == detail_test ]] && extra=("$1/Immich/DetailHost.cpp")
    clang++ -std=c++17 -O1 -ffp-contract=off -DFOTUFILM_HALIDE_ENABLED -I"$1" -I"$1/include" -I/opt/halide/include \
      "/engine/test/host/$2.cpp" "${extra[@]}" -L/opt/halide/lib -lHalide -Wl,-rpath,/opt/halide/lib -o "$3"
  }
  SOURCE=/engine/fotufilm/Sources/FotufilmHalide
  build "$SOURCE" stages_test "$OUT/stages_test"
  build "$SOURCE" detail_test "$OUT/detail_test"
  status=0
  "$OUT/stages_test" "$CASES" || status=1
  "$OUT/detail_test" "$CASES" || status=1
  [[ $status -eq 0 ]] || exit 1
  [[ "${1:-}" == --mutations ]] || exit 0
  # Each line: a label, the file (under Sources/FotufilmHalide), the test it must fail, and a sed
  # expression that breaks one part of the stage.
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
curve table off by one sample|Immich/Stages.h|stages_test|s/Expr base = slots::kCurve + channel \* slots::kCurveSamples + index;/Expr base = slots::kCurve + channel * slots::kCurveSamples + index + 1;/
curve read in linear light|Immich/Stages.h|stages_test|s/Expr encoded = detail::srgb_encode(Halide::max(value, 0.0f), approximate);/Expr encoded = Halide::max(value, 0.0f);/
curve channels swapped|Immich/Stages.h|stages_test|s/RGB out{through(in.r, 0), through(in.g, 1), through(in.b, 2)};/RGB out{through(in.r, 2), through(in.g, 1), through(in.b, 0)};/
a band centre moved|Immich/Stages.h|stages_test|s/constexpr float kBandCentres\[8\] = {0, 30, 60, 120, 180, 240, 270, 300};/constexpr float kBandCentres[8] = {0, 30, 60, 120, 180, 220, 270, 300};/
hue turned the other way|Immich/Stages.h|stages_test|s/Expr c = detail::series_cos(shift), s = detail::series_sin(shift) \* 0.57735027f;/Expr c = detail::series_cos(shift), s = -detail::series_sin(shift) * 0.57735027f;/
hue turn leaves the gamut|Immich/Stages.h|stages_test|s/(level_channel - y) \* (fit \* chroma_scale)/(level_channel - y) * chroma_scale/
hue turn loses the luminance|Immich/Stages.h|stages_test|s/RGB level{turned.r + lift, turned.g + lift, turned.b + lift};/RGB level{turned.r, turned.g, turned.b};/
HSL luminance not weighted by saturation|Immich/Stages.h|stages_test|s/\* 1.5f \* hue.saturation;/* 1.5f;/
mix ignores saturation|Immich/Stages.h|stages_test|s/Expr stops = detail::banded(configuration, hue.degrees, slots::kMix, 1) \* hue.saturation;/Expr stops = detail::banded(configuration, hue.degrees, slots::kMix, 1);/
toning balance reversed|Immich/Stages.h|stages_test|s/Expr pivot = 0.5f - 0.35f \* t(6);/Expr pivot = 0.5f + 0.35f * t(6);/
calibration matrix by columns|Immich/Stages.h|stages_test|s/RGB turned{m(0) \* scene.r + m(1) \* scene.g + m(2) \* scene.b,/RGB turned{m(0) * scene.r + m(3) * scene.g + m(6) * scene.b,/
shadow tint not keyed to the shadows|Immich/Stages.h|stages_test|s/Expr tint = m(9) \* shadow;/Expr tint = m(9);/
vignette ignores where the tile sits|Immich/Stages.h|stages_test|s/Expr fx = (Halide::cast<float>(x) + slot(configuration, 0) + 0.5f)/Expr fx = (Halide::cast<float>(x) + 0.5f)/
vignette spares nothing|Immich/Stages.h|stages_test|s/factor + (1.0f - factor) \* highlights \* bright/factor/
a stage on at its default|Immich/Stages.h|stages_test|s/return detail::chosen(slot(configuration, slots::kHslOn) != 0.0f, out, in);/return out;/
colour noise ratio by the wrong channel|Immich/Detail.h|detail_test|s/Expr ratio = colour_blur(x, y, c) \/ Halide::max(colour_blur(x, y, 3), 1.0e-12f);/Expr ratio = colour_blur(x, y, c) \/ Halide::max(colour_blur(x, y, 1), 1.0e-12f);/
guided filter threshold ignores detail|Immich/Detail.h|detail_test|s/(1.25f - v(kNoiseLuminanceDetail))/(1.25f)/
texture band reversed|Immich/Detail.h|detail_test|s/soft(fine(x, y, 0) - coarse(x, y, 0), 0.5f)/soft(coarse(x, y, 0) - fine(x, y, 0), 0.5f)/
clarity against the pixel not its surroundings|Immich/Detail.h|detail_test|s/soft(level_now - broad, 1.0f)/soft(level_now, 1.0f)/
dehaze takes less of the dark floor|Immich/Detail.h|detail_test|s/Expr cleared = (value - 0.9f \* amount \* dark)/Expr cleared = (value - 0.8f * amount * dark)/
sharpening halo limit ignores detail|Immich/Detail.h|detail_test|s/(detail \* soft(high, 1.0f) + (1.0f - detail) \* soft(high, 0.15f))/soft(high, 1.0f)/
sharpening unbounded beside black|Immich/Detail.h|detail_test|s/detail \* soft(high, 1.0f)/detail * high/
halation grid at full resolution for a small halo|Immich/DetailPlan.h|detail_test|s/constexpr float kHalationLeastSigma = 2.0f;/constexpr float kHalationLeastSigma = 0.5f;/
masking slope not scaled by sigma|Immich/Detail.h|detail_test|s/Expr slope = Halide::sqrt(gx \* gx + gy \* gy) \* Halide::max(Expr(sharpen.sigma), 1.0f);/Expr slope = Halide::sqrt(gx * gx + gy * gy);/
halation colour weights swapped|Immich/Detail.h|detail_test|s/c == 1, 0.05f + 0.95f \* kept, 0.01f + 0.99f \* kept/c == 1, 0.01f + 0.99f * kept, 0.05f + 0.95f * kept/
grid not anchored to the frame|Immich/Detail.h|detail_test|s/Expr fx = x + origin_x, fy = y + origin_y;/Expr fx = x, fy = y;/
grid cells off by half a cell|Immich/Detail.h|detail_test|s/Expr sx = (Halide::cast<float>(fx) + 0.5f) \/ stride - 0.5f;/Expr sx = Halide::cast<float>(fx) \/ stride;/
reach too short for texture|Immich/DetailPlan.h|detail_test|s/if (plan.texture()) fine = std::max(fine, plan.texture_coarse.radius);/if (plan.texture()) fine = std::max(fine, plan.texture_coarse.radius \/ 2);/
reach leaves out the second blur of the guided filter|Immich/DetailPlan.h|detail_test|s/plan.noise_luminance() ? 2 \* plan.luminance.radius : 0/plan.noise_luminance() ? plan.luminance.radius : 0/
band written back too early|Immich/DetailHost.cpp|detail_test|s/write_back(top + rows - reach);/write_back(top + rows);/
grid blur not renormalised at its edges|Immich/DetailPlan.h|detail_test|s/across\[size_t(y) \* w + x\] = float(sum \/ weight);/across[size_t(y) * w + x] = float(sum);/
MUTATIONS
  [[ $survived -eq 0 ]] || { echo "$survived mutation(s) survived"; exit 1; }
  echo "every mutation was killed"
' bash "$@"
