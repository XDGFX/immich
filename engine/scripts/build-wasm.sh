#!/bin/bash
# Builds the browser engine (WebGPU and SIMD wasm, packs, raw and HDR decoders) in the wasm image,
# into engine/fotufilm/web/public, then bundles it for the web app (engine/web) into
# web/static/engine. Neither is committed. See engine/README.md.
#   build-wasm.sh             # build and bundle; packs, kernels and the link are kept while unchanged
#   build-wasm.sh --dry-run   # only say what would be kept and what made again (scripts/wasm/keys.sh)
set -euo pipefail
ENGINE="$(cd "$(dirname "$0")/.." && pwd -P)"
if [[ "${1:-}" == --dry-run ]]; then
  exec "$ENGINE/scripts/docker.sh" wasm env BUILD_DRY_RUN=1 bash /engine/scripts/wasm/build.sh
fi
"$ENGINE/scripts/docker.sh" wasm bash /engine/scripts/wasm/build.sh
"$ENGINE/scripts/bundle-web.sh"
