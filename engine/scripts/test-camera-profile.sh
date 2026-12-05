#!/bin/bash
# The camera profile pipeline against the DNG specification's closed forms on synthetic profiles
# (engine/test/camera-profile/cases.mjs), through the ffc_camera_profile_apply libFotufilmHost.so
# ships: the code the browser's raw decoder compiles too. Needs no Adobe file and no fixture. Run
# scripts/build-linux.sh first.
set -euo pipefail
ENGINE="$(cd "$(dirname "$0")/.." && pwd -P)"
[[ -x "$ENGINE/build/linux/camera_profile_test" ]] || { echo "Run engine/scripts/build-linux.sh first." >&2; exit 1; }
node "$ENGINE/test/camera-profile/cases.mjs" "$ENGINE/build/camera-profile-cases"
exec "$ENGINE/scripts/docker.sh" linux /engine/build/linux/camera_profile_test /engine/build/camera-profile-cases
