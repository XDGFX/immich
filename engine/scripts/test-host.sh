#!/bin/bash
# Engine input fixes 3 and 7 through Fotufilm's C host interface. Run scripts/build-linux.sh first.
set -euo pipefail
ENGINE="$(cd "$(dirname "$0")/.." && pwd -P)"
node "$ENGINE/scripts/fixtures.mjs" check --originals-only
[[ -x "$ENGINE/build/linux/host_test" ]] || { echo "Run engine/scripts/build-linux.sh first." >&2; exit 1; }
exec "$ENGINE/scripts/docker.sh" linux bash -euo pipefail -c '
  mkdir -p /engine/build/host-scratch
  /engine/build/linux/host_test /engine/build/host-scratch /fixtures
'
