#!/bin/bash
# Bundles the browser engine for the web app into web/static/engine (git-ignored), with Fotufilm's
# pinned web dependencies (engine/fotufilm/web/package-lock.json). Needs Node; run after
# engine/scripts/build-wasm.sh has written engine/fotufilm/web/public.
set -euo pipefail
ENGINE="$(cd "$(dirname "$0")/.." && pwd -P)"
[[ -f "$ENGINE/fotufilm/web/public/fotufilm.wasm" ]] || {
  echo "The browser engine is not built. Run engine/scripts/build-wasm.sh first." >&2
  exit 1
}
(cd "$ENGINE/fotufilm/web" && npm ci --no-audit --no-fund --loglevel=error)
node "$ENGINE/web/bundle.mjs"
echo "Bundled the engine into web/static/engine."
