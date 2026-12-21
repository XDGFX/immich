#!/usr/bin/env bash
# Builds, checks and runs the Immich Android app in a container, so the Mac needs Docker and nothing else.
# README.md beside this script covers the caches, the signing keys and the limits.
#
#   ./build.sh image                 build the image (also happens whenever Dockerfile or in-container.sh change)
#   ./build.sh apk [debug|release]   codegen if its inputs changed, then an arm64 APK in out/ (default release)
#   ./build.sh check                 the gate for mobile changes: analyse, format, unit tests, as upstream's CI runs them
#   ./build.sh run [flutter flags]   flutter run with hot reload on the phone the Mac's adb server sees
#   ./build.sh adb devices           adb in the container, talking to the Mac's adb server
#   ./build.sh codegen               codegen only
#   ./build.sh keys                  create the signing keys that are missing; never replaces one
#   ./build.sh clean [--all]         free this checkout's build output and the Gradle build cache; --all frees everything
#   ./build.sh <command...>          anything else runs in the container from mobile/, e.g. bash, flutter doctor -v
#
# IMMICH_SRC         the checkout to build (default: the one this script is in). Another checkout's
#                    APKs and check results go in out/<its name>/ here, so nothing is added to it.
# IMMICH_APP_KEYS    the folder holding the signing keys (default: ~/.config/immich-app)
# SKIP_CODEGEN=1     go straight to the Flutter build
# TARGET_PLATFORM    default android-arm64; the others need more Rust targets in the image
set -euo pipefail

HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)
SRC=$(cd "${IMMICH_SRC:-$HERE/../..}" && pwd -P)
KEYS=${IMMICH_APP_KEYS:-$HOME/.config/immich-app}
P=immich-app-build

# The image is named after what it is built from, so an edit to either file means a new image.
IMAGE=$P:$(cat "$HERE/Dockerfile" "$HERE/in-container.sh" | shasum -a 256 | cut -c1-12)
# Build output belongs to one checkout, so that two worktrees can build at the same time.
# checkout_name <absolute path>
checkout_name() {
  local name
  name=$(basename "$1")
  echo "${name//[^A-Za-z0-9_.-]/-}-$(printf %s "$1" | shasum -a 256 | cut -c1-8)"
}
CHECKOUT=$(checkout_name "$SRC")
OUT_VOLUME=$P-out-$CHECKOUT
# APKs and check results stay beside this script, where out/ is git-ignored, whichever checkout is built.
OUT=$HERE/out
[[ $SRC == "$(cd "$HERE/../.." && pwd -P)" ]] || OUT=$OUT/$CHECKOUT

die() {
  echo "error: $*" >&2
  exit 1
}

build_image() { docker build --platform linux/arm64 -t "$IMAGE" "$HERE"; }
ensure_image() { docker image inspect "$IMAGE" >/dev/null 2>&1 || build_image; }

running() { docker ps -q --filter "label=$1" | grep -q .; }

volume_sizes=
free_volume() {
  docker volume inspect "$1" >/dev/null 2>&1 || return 0
  [[ -n $volume_sizes ]] || volume_sizes=$(docker system df -v --format '{{range .Volumes}}{{println .Name .Size}}{{end}}')
  docker volume rm "$1" >/dev/null
  echo "freed $(awk -v v="$1" '$1 == v { print $2 }' <<<"$volume_sizes")  volume $1"
}

# Frees the build output of checkouts that no longer exist, which is otherwise kept for ever: each
# worktree's volume is 1 to 5 GB. A volume names its checkout in a label; one made before the label
# existed is kept only while a worktree of this repository has its name.
free_orphans() {
  local v src live=" "
  while read -r src; do
    [[ -d $src ]] && live+="$P-out-$(checkout_name "$(cd "$src" && pwd -P)") "
  done < <(git -C "$SRC" worktree list --porcelain 2>/dev/null | sed -n 's/^worktree //p')
  for v in $(docker volume ls -q | grep "^$P-out-"); do
    ! running "$P.checkout=${v#"$P"-out-}" || continue
    src=$(docker volume inspect -f "{{index .Labels \"$P.src\"}}" "$v")
    if [[ -n $src ]]; then
      [[ -d $src ]] || free_volume "$v"
    elif [[ $live != *" $v "* ]]; then
      free_volume "$v"
    fi
  done
}

clean() {
  local all=${1:-} v
  [[ -z $all || $all == --all ]] || die "clean takes --all or nothing"
  if [[ -n $all ]]; then
    ! running "$P.checkout" || die "a build is running; stop it first"
  else
    ! running "$P.checkout=$CHECKOUT" || die "a build of this checkout is running; stop it first"
  fi
  if [[ -n $all ]]; then
    for v in $(docker volume ls -q | grep "^$P-"); do free_volume "$v"; done
    docker image ls --format '{{.Repository}}:{{.Tag}} {{.Size}}' "$P" | while read -r v size; do
      docker image rm "$v" >/dev/null
      echo "freed $size  image $v"
    done
    if [[ -d $HERE/out ]]; then
      echo "freed $(du -sh "$HERE/out" | cut -f1 | tr -d ' ')  $HERE/out"
      rm -rf "$HERE/out"
    fi
    echo "Docker's build cache still holds the image's layers; 'docker builder prune' frees them, for every image."
    return
  fi
  free_volume "$OUT_VOLUME"
  free_orphans
  docker volume inspect "$P-gradle" >/dev/null 2>&1 || return 0
  if running "$P.checkout"; then
    echo "kept the Gradle build cache: another checkout is building"
    return
  fi
  ensure_image
  # shellcheck disable=SC2016
  docker run --rm --entrypoint sh -v "$P-gradle:/cache/gradle" "$IMAGE" -c '
    for d in /cache/gradle/caches/build-cache-*; do
      [ -d "$d" ] || continue
      echo "freed $(du -sh "$d" | cut -f1)  Gradle build cache"
      rm -rf "$d"
    done'
}

# What git sees in the folders codegen reads and writes.
tracked_state() {
  git -C "$SRC" status --porcelain -- mobile open-api native i18n
  git -C "$SRC" diff -- mobile open-api native i18n | shasum -a 256
}

# Adds the one part of the check that needs git, then prints what the container recorded.
# check_report <exit status of the container>
check_report() {
  local dir=$OUT/check status=$1
  [[ -f $dir/failures ]] || die "check did not start (exit status $status), so there is no result"
  if [[ $(tracked_state) == "$before" ]]; then
    echo "tracked files: unchanged by codegen" >>"$dir/summary"
  else
    echo "tracked files: CHANGED by codegen (git status shows which)" >>"$dir/summary"
    echo tracked-files >>"$dir/failures"
  fi
  echo
  echo "== check"
  sed 's/^/   /' "$dir/summary"
  if [[ ! -f $dir/complete ]]; then
    if grep -qx codegen "$dir/failures"; then
      echo "check: FAILED, codegen did not finish so nothing else ran"
    else
      echo "check: FAILED, it stopped before the end (exit status $status)"
    fi
    return 1
  fi
  if [[ -s $dir/failures ]]; then
    echo "failures:"
    sed 's/^/   /' "$dir/failures"
    echo "check: FAILED"
    return 1
  fi
  if ((status)); then
    echo "check: FAILED, the container exited with status $status"
    return 1
  fi
  echo "check: passed"
}

need_key() {
  [[ -s $KEYS/$1 ]] || die "$KEYS/$1 is missing. '$0 keys' creates the signing keys that are missing; see README.md."
}

cmd=${1:-help}
case $cmd in
  help | -h | --help)
    awk 'NR > 1 && /^#/ { sub(/^# ?/, ""); print; next } NR > 1 { exit }' "$0"
    exit
    ;;
  image)
    build_image
    exit
    ;;
  clean)
    shift
    clean "$@"
    exit
    ;;
esac
ensure_image

# Build output stays off the Mac's file system, where many small files are slow. One volume, mounted in pieces.
out_dirs=(mobile/build mobile/.dart_tool mobile/android/.gradle native/target native/native_core/.dart_tool)
mounts=(
  -v "$SRC:/work/immich"
  -v "$OUT:/out"
  -v "$P-gradle:/cache/gradle"
  -v "$P-pub:/cache/pub"
  -v "$P-cargo:/cache/cargo"
  -v "$P-android-sdk:/cache/android-sdk"
)
for d in "${out_dirs[@]}"; do
  mounts+=(--mount "type=volume,src=$OUT_VOLUME,dst=/work/immich/$d,volume-subpath=${d//\//_}")
done

# Gradle looks for the debug key in ~/.android, and build.gradle for the release key in mobile/android.
# Docker leaves an empty file in the checkout where it mounts each release file; those are removed below.
placeholders=("$SRC/mobile/android/key.jks" "$SRC/mobile/android/key.properties")
debug_key() {
  need_key debug.keystore
  mounts+=(-v "$KEYS/debug.keystore:/root/.android/debug.keystore:ro")
}
release_key() {
  need_key release.jks
  need_key key.properties
  mounts+=(
    -v "$KEYS/release.jks:/work/immich/mobile/android/key.jks:ro"
    -v "$KEYS/key.properties:/work/immich/mobile/android/key.properties:ro"
  )
}

flags=(--rm --platform linux/arm64 --label "$P.checkout=$CHECKOUT")
# No Gradle daemon: daemons are listed in the shared Gradle volume and reached over loopback, so a
# second `run`, sharing the host network, would hand its build to the first one's daemon and checkout.
flags+=(-e GRADLE_OPTS=-Dorg.gradle.daemon=false)
[[ -t 0 && -t 1 ]] && flags+=(-it)
# Only the commands meant to reach the phone get the Mac's adb server. With the host network, OrbStack
# makes the Mac's localhost the container's, which is where adb forwards the Dart VM service port.
phone=(--network host -e ADB_SERVER_SOCKET=tcp:127.0.0.1:5037)
case $cmd in
  apk)
    case ${2:-release} in
      debug) debug_key ;;
      release) release_key ;;
      *) die "apk takes debug or release, not '$2'" ;;
    esac
    ;;
  run)
    flags+=("${phone[@]}")
    # Without a terminal the keys (r, R, q) arrive on a pipe, which has to stay open.
    [[ -t 0 && -t 1 ]] || flags+=(-i)
    debug_key
    [[ " $* " != *" --release "* ]] || release_key
    ;;
  adb) flags+=("${phone[@]}") ;;
  keys)
    mkdir -p "$KEYS"
    chmod 700 "$KEYS"
    mounts+=(-v "$KEYS:/keys")
    ;;
  check)
    before=$(tracked_state)
    # A run that never starts must not report the last run's result.
    rm -rf "$OUT/check"
    ;;
  *) [[ ! -s $KEYS/debug.keystore ]] || debug_key ;;
esac

free_orphans
mkdir -p "$OUT"
docker volume inspect "$OUT_VOLUME" >/dev/null 2>&1 ||
  docker volume create --label "$P.src=$SRC" "$OUT_VOLUME" >/dev/null
docker run --rm --entrypoint mkdir -w /o -v "$OUT_VOLUME:/o" "$IMAGE" -p "${out_dirs[@]//\//_}"
status=0
docker run "${flags[@]}" "${mounts[@]}" -e SKIP_CODEGEN -e TARGET_PLATFORM -e "HOST_OUT=$OUT" "$IMAGE" "$@" || status=$?
if ! running "$P.checkout=$CHECKOUT"; then
  for f in "${placeholders[@]}"; do
    [[ -s $f ]] || rm -f "$f"
  done
fi

case $cmd in
  keys) [[ ! -e $KEYS/release.jks ]] || chmod 600 "$KEYS/release.jks" "$KEYS/key.properties" ;;
  check)
    check_report "$status"
    exit
    ;;
esac
exit "$status"
