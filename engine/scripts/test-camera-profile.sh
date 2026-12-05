#!/bin/bash
# The camera profile pipeline (ImmichCameraProfile.cpp, the code both hosts run) against the DNG
# specification on synthetic profiles of our own (engine/test/camera-profile/cases.mjs: closed forms
# and a second implementation, reference.mjs). Compiled from source in the linux image with the
# codecs' own flags (Package.swift: no fused multiply-adds), so it needs no other build and no
# Adobe file.
#
#   engine/scripts/test-camera-profile.sh               # the cases
#   engine/scripts/test-camera-profile.sh --mutations   # also: each mutation below must fail them
set -euo pipefail
ENGINE="$(cd "$(dirname "$0")/.." && pwd -P)"
node "$ENGINE/test/camera-profile/cases.mjs" "$ENGINE/build/camera-profile-cases"
exec "$ENGINE/scripts/docker.sh" linux bash -euo pipefail -c '
  SOURCE=/engine/fotufilm/Sources/CFotufilmCodecs
  OUT=/engine/build/camera-profile-test
  mkdir -p "$OUT"
  build() {  # build SOURCE.cpp BINARY
    clang++ -std=c++17 -O2 -ffp-contract=off -I"$SOURCE/include" -I"$SOURCE" \
      /engine/test/host/camera_profile_test.cpp "$1" -o "$2"
  }
  build "$SOURCE/ImmichCameraProfile.cpp" "$OUT/camera_profile_test"
  "$OUT/camera_profile_test" /engine/build/camera-profile-cases
  [[ "${1:-}" == --mutations ]] || exit 0
  # Each line: a label, then a sed expression that breaks one part of the pipeline.
  survived=0
  while IFS="|" read -r label expression; do
    [[ -n "$label" ]] || continue
    sed -e "$expression" "$SOURCE/ImmichCameraProfile.cpp" > "$OUT/mutant.cpp"
    if cmp -s "$SOURCE/ImmichCameraProfile.cpp" "$OUT/mutant.cpp"; then
      echo "MUTATION NOT APPLIED: $label"; survived=$((survived + 1)); continue
    fi
    build "$OUT/mutant.cpp" "$OUT/mutant"
    if "$OUT/mutant" /engine/build/camera-profile-cases > "$OUT/mutant.log" 2>&1; then
      echo "SURVIVED: $label"; survived=$((survived + 1))
    else
      echo "killed: $label ($(grep -c "^FAIL" "$OUT/mutant.log") cases fail)"
    fi
  done <<MUTATIONS
hue index off by one|s/int hIndex0 = int(hScaled), sIndex0 = int(sScaled);/int hIndex0 = int(hScaled) + 1, sIndex0 = int(sScaled);/
hue wrap removed|s/        hIndex1 = 0;/        hIndex1 = hIndex0;/
saturation index off by one|s/int hIndex0 = int(hScaled), sIndex0 = int(sScaled);/int hIndex0 = int(hScaled), sIndex0 = int(sScaled) > 0 ? int(sScaled) - 1 : 0;/
value axis ignored|s/        vFract1 = vScaled - float(vIndex0);/        vFract1 = 0.0f; vIndex0 = 0;/
sRGB encoding ignored|s/    table.srgb = encoding == 1;/    table.srgb = false;/
illuminants swapped|s/            const auto \&low = swapped ? step.table.second : step.table.first;/            const auto \&low = swapped ? step.table.first : step.table.second;/
matrix weight inverted|s/    const double weight = weightAt(kelvin);/    const double weight = 1 - weightAt(kelvin);/
forward matrix not normalised|s/            for (int c = 0; c < 3; ++c) cameraToD50\[r \* 3 + c\] \*= d50\[r\] \/ one\[r\];/            (void)d50;/
negative parts not kept aside|s/            const float lr = r < 0.0f ? r : 0.0f, lg = g < 0.0f ? g : 0.0f, lb = b < 0.0f ? b : 0.0f;/            const float lr = 0.0f, lg = 0.0f, lb = 0.0f;/
saturation not capped|s/    if (s > 1.0f) s = 1.0f;/    (void)0;/
non-finite table entries accepted|s/            if (!(std::fabs(hue) <= 360)/            if (false \&\& !(std::fabs(hue) <= 360)/
MUTATIONS
  [[ $survived -eq 0 ]] || { echo "$survived mutation(s) survived"; exit 1; }
  echo "every mutation was killed"
' bash "$@"
