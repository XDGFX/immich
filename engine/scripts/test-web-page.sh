#!/bin/bash
# The web app's engine check page (/utilities/engine) loads the browser engine and renders an
# original with a film, in Playwright's Chromium against the mocked API. Builds the web app first
# (the bundle in web/static/engine goes into it). Run engine/scripts/build-wasm.sh before this.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd -P)"
node "$ROOT/engine/scripts/fixtures.mjs" check --originals-only
[[ -f "$ROOT/web/static/engine/immich-engine.js" ]] || { echo "Run engine/scripts/build-wasm.sh first." >&2; exit 1; }
PNPM=(npx -y pnpm@12.15.0)
"${PNPM[@]}" --dir "$ROOT/web" run build
IMMICH_ENGINE_REQUIRED=1 "${PNPM[@]}" --dir "$ROOT/web" exec playwright test test/medium/specs/utilities/engine.spec.ts "$@"
