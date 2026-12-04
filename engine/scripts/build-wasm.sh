#!/bin/bash
# Builds the browser engine (WebGPU and SIMD wasm, packs, raw and HDR decoders) in the wasm image,
# into engine/fotufilm/web/public, then bundles it for the web app (engine/web) into
# web/static/engine. Neither is committed. See engine/README.md.
set -euo pipefail
ENGINE="$(cd "$(dirname "$0")/.." && pwd -P)"
"$ENGINE/scripts/docker.sh" wasm bash /engine/scripts/wasm/build.sh
"$ENGINE/scripts/bundle-web.sh"
