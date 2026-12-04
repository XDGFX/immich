#!/bin/bash
# Builds immich-render's image from the repo (engine/docker/Dockerfile, target `render`), and with
# `run` starts it as Cal's server would: 2 GB, the originals and the private profiles folder read
# only, a volume for the films in use. engine/render/README.md has the details.
#   render.sh build
#   render.sh run NAME PORT ORIGINALS [PROFILES]     # detached; stop with `docker stop NAME`
#   render.sh source                                 # the hash of the tree the image is built from
#   render.sh save DIRECTORY                         # the built image as a tarball for `docker load`
# `run` also mounts IMMICH_RENDER_EXTRA_ORIGINALS, if set, read only at /extra (the tests' own
# synthetic originals). The image is labelled with `source`, so a test can tell a stale one.
set -euo pipefail
ENGINE="$(cd "$(dirname "$0")/.." && pwd -P)"
IMAGE="${IMMICH_RENDER_IMAGE:-immich-render}"
# Everything the image is built from: the tracked files under engine/ and any change to them.
source_hash() {
  (cd "$ENGINE/.." && git ls-files -s engine && git diff HEAD -- engine && git ls-files --others --exclude-standard engine \
    | xargs -I{} shasum -a 256 {}) | shasum -a 256 | cut -c1-16
}
build() {
  BUILD_ARGS=(--label "immich.render.source=$(source_hash)")
  [[ -n "${IMMICH_ENGINE_LLVM_URL:-}" ]] && BUILD_ARGS+=(--build-arg "LLVM_URL=$IMMICH_ENGINE_LLVM_URL")
  docker build --quiet "${BUILD_ARGS[@]}" --target render -t "$IMAGE" \
    -f "$ENGINE/docker/Dockerfile" "$ENGINE" >/dev/null
}
case "${1:-}" in
  build) build ;;
  source) source_hash ;;
  save)
    [[ $# -ge 2 ]] || { echo "usage: render.sh save DIRECTORY" >&2; exit 2; }
    build
    mkdir -p "$2"
    docker save "$IMAGE" | gzip -1 > "$2/$IMAGE.tar.gz"
    echo "Wrote $2/$IMAGE.tar.gz: on the other host, gunzip -c $IMAGE.tar.gz | docker load"
    ;;
  run)
    [[ $# -ge 4 ]] || { echo "usage: render.sh run NAME PORT ORIGINALS [PROFILES]" >&2; exit 2; }
    build
    MOUNTS=(-v "$4:/photos:ro")
    [[ -n "${5:-}" ]] && MOUNTS+=(-v "$5:/profiles:ro")
    if [[ -n "${IMMICH_RENDER_EXTRA_ORIGINALS:-}" ]]; then
      MOUNTS+=(-v "$IMMICH_RENDER_EXTRA_ORIGINALS:/extra:ro" -e IMMICH_RENDER_ORIGINALS=/photos:/extra)
    fi
    docker run -d --rm --name "$2" --memory 2g --memory-swap 2g -p "127.0.0.1:$3:3010" \
      "${MOUNTS[@]}" -v "$2-state:/var/lib/immich-render" \
      ${IMMICH_RENDER_FILMS:+-e IMMICH_RENDER_FILMS="$IMMICH_RENDER_FILMS"} "$IMAGE" >/dev/null
    echo "immich-render running as $2 on 127.0.0.1:$3"
    ;;
  *) echo "usage: render.sh build | run NAME PORT ORIGINALS [PROFILES] | source | save DIRECTORY" >&2; exit 2 ;;
esac
