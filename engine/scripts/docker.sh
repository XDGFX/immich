#!/bin/bash
# Runs a command in one of the engine's toolchain images (engine/docker/Dockerfile), building the
# image first if it has changed. engine/ is mounted at /engine and the fixtures directory, read
# only, at /fixtures.
#   docker.sh codecs|linux|wasm COMMAND...
set -euo pipefail
ENGINE="$(cd "$(dirname "$0")/.." && pwd -P)"
TARGET="$1"
shift
FIXTURES="${IMMICH_ENGINE_FIXTURES:-$HOME/.cache/immich-engine-fixtures}"
mkdir -p "$FIXTURES" "$ENGINE/build"
# IMMICH_ENGINE_LLVM_URL: a mirror of the pinned LLVM release (its checksum is still checked).
BUILD_ARGS=()
[[ -n "${IMMICH_ENGINE_LLVM_URL:-}" ]] && BUILD_ARGS+=(--build-arg "LLVM_URL=$IMMICH_ENGINE_LLVM_URL")
docker build --quiet ${BUILD_ARGS[@]+"${BUILD_ARGS[@]}"} --target "$TARGET" -t "immich-engine-$TARGET" \
  -f "$ENGINE/docker/Dockerfile" "$ENGINE" >/dev/null
TTY=()
[[ -t 0 && -t 1 ]] && TTY=(-t)
exec docker run --rm -i ${TTY[@]+"${TTY[@]}"} --memory "${IMMICH_ENGINE_MEMORY:-8g}" \
  -v "$ENGINE:/engine" -v "$FIXTURES:/fixtures:ro" -w /engine \
  -e IMMICH_ENGINE_FIXTURES=/fixtures \
  "immich-engine-$TARGET" "$@"
