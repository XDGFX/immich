#!/bin/bash
# Builds immich-render's image from the repo (engine/docker/Dockerfile, target `render`), and with
# `run` starts it as Cal's server would: 2 GB, the originals and the private profiles folder read
# only, a volume for the films in use. engine/render/README.md has the details.
#   render.sh build
#   render.sh run NAME PORT ORIGINALS [PROFILES]     # detached; stop with `docker stop NAME`
set -euo pipefail
ENGINE="$(cd "$(dirname "$0")/.." && pwd -P)"
IMAGE="${IMMICH_RENDER_IMAGE:-immich-render}"
build() {
  BUILD_ARGS=()
  [[ -n "${IMMICH_ENGINE_LLVM_URL:-}" ]] && BUILD_ARGS+=(--build-arg "LLVM_URL=$IMMICH_ENGINE_LLVM_URL")
  docker build --quiet ${BUILD_ARGS[@]+"${BUILD_ARGS[@]}"} --target render -t "$IMAGE" \
    -f "$ENGINE/docker/Dockerfile" "$ENGINE" >/dev/null
}
case "${1:-}" in
  build) build ;;
  run)
    [[ $# -ge 4 ]] || { echo "usage: render.sh run NAME PORT ORIGINALS [PROFILES]" >&2; exit 2; }
    build
    MOUNTS=(-v "$4:/photos:ro")
    [[ -n "${5:-}" ]] && MOUNTS+=(-v "$5:/profiles:ro")
    docker run -d --rm --name "$2" --memory 2g --memory-swap 2g -p "127.0.0.1:$3:3010" \
      "${MOUNTS[@]}" -v "$2-state:/var/lib/immich-render" \
      ${IMMICH_RENDER_FILMS:+-e IMMICH_RENDER_FILMS="$IMMICH_RENDER_FILMS"} "$IMAGE" >/dev/null
    echo "immich-render running as $2 on 127.0.0.1:$3"
    ;;
  *) echo "usage: render.sh build | run NAME PORT ORIGINALS [PROFILES]" >&2; exit 2 ;;
esac
