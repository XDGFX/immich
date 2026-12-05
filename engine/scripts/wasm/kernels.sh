#!/bin/bash
# The SIMD kernels for build.sh, inside the wasm image: what Fotufilm's generator writes for a list
# of feature masks (fotufilm/tools/generate_halide_wasm_cpu.cpp), into OUTPUT/cpu, made one variant
# per process and kept between builds while nothing that makes them changes (keys.sh lists it all).
#
#   kernels.sh OUTPUT MASK...    # KERNEL_JOBS processes at once (1); BUILD_DRY_RUN=1 makes nothing
#
# - One variant a process: Halide names some arguments with a counter that runs on through a
#   process, so a variant compiled after others differs (in names only) from one compiled alone.
#   Compiled alone, each is the same whenever and wherever it is made (three builds gave
#   byte-identical kernels), so a kept one is the one a fresh build would make.
# - Fotufilm's generator, given only the first mask, makes that variant with Halide's runtime and the
#   flexible, print, plain and transport modules; scripts/wasm/generate_develop.cpp makes each other
#   variant without the runtime, as Fotufilm's generator does after its first.
# - A job's files are kept only when the generator succeeded and every file it should have made is
#   there and not empty, with their hashes, moved into place in one step; a kept folder is used only
#   when its files still match those hashes. A generator that fails, or is killed, fails the build.
# - Kernels of any other key are deleted once this key's are complete.
# - Memory: one process peaks at 3.6 GB (variants 1262 and 17646, measured, 59-63 s each alone). Two
#   such at once overran Docker's 8 GB and swapped (variant 1262 took 22 minutes), so one runs at a
#   time; KERNEL_JOBS=2 only where Docker has 12 GB or more.
set -euo pipefail
OUTPUT="$1"
shift
MASKS=("$@")
HALIDE_PREFIX=/opt/halide
JOBS="${KERNEL_JOBS:-1}"
CPU="$OUTPUT/cpu"
CACHE="$OUTPUT/kernel-cache"
GENERATOR_FLAGS=(-std=c++17 -O2 -I"$HALIDE_PREFIX/include" -ISources/FotufilmHalide/include -ISources/FotufilmHalide
  -L"$HALIDE_PREFIX/lib" -lHalide -Wl,-rpath,"$HALIDE_PREFIX/lib")
cd /engine/fotufilm
source /engine/scripts/wasm/keys.sh
mkdir -p "$OUTPUT"

clang++ "${GENERATOR_FLAGS[@]}" tools/generate_halide_wasm_cpu.cpp -o "$OUTPUT/generate"
clang++ "${GENERATOR_FLAGS[@]}" /engine/scripts/wasm/generate_develop.cpp -o "$OUTPUT/generate_develop"
KEY=$(kernel_inputs | key)

# Each variant once, with the first mask that asks for it; the first mask's variant carries the runtime.
declare -A MASK_OF=()
ORDER=()
while read -r mask variant; do
  [[ -n "${MASK_OF[$variant]:-}" ]] && continue
  MASK_OF[$variant]=$mask
  ORDER+=("$variant")
done < <("$OUTPUT/generate_develop" --variants "${MASKS[@]}")
FIRST="${ORDER[0]}"
RUNTIME_FILES="develop_$FIRST develop_flexible develop_flexible_annular print_0 print_1 print_2 print_3 plain_float transport"

# A job: `runtime` or a variant, with its mask, and its files.
job_mask() { if [[ "$1" == runtime ]]; then echo "${MASK_OF[$FIRST]}"; else echo "${MASK_OF[$1]}"; fi; }
job_files() { if [[ "$1" == runtime ]]; then echo "$RUNTIME_FILES"; else echo "develop_$1"; fi; }
kept_at() { echo "$CACHE/$KEY-$1-$(job_mask "$1")"; }
# A kept folder is good when it lists every file the job makes and they still hash as listed.
kept_good() {
  local folder="$1" file
  [[ -f "$folder/SHA256SUMS" ]] || return 1
  for file in $(job_files "$2"); do grep -q " $file.a\$" "$folder/SHA256SUMS" && grep -q " $file.h\$" "$folder/SHA256SUMS" || return 1; done
  (cd "$folder" && sha256sum --quiet -c SHA256SUMS) >/dev/null 2>&1
}

rm -rf "$CPU"
mkdir -p "$CPU" "$CACHE"
TO_MAKE=()
KEPT=0
for job in runtime "${ORDER[@]:1}"; do
  folder="$(kept_at "$job")"
  if kept_good "$folder" "$job"; then
    KEPT=$((KEPT + 1))
    for file in $(job_files "$job"); do cp "$folder/$file.a" "$folder/$file.h" "$CPU/"; done
  else
    rm -rf "$folder"
    TO_MAKE+=("$job")
  fi
done
echo "  kernels: key $KEY, ${#ORDER[@]} develop variants and the runtime set; $KEPT kept, ${#TO_MAKE[@]} to make"
if [[ -n "${BUILD_DRY_RUN:-}" ]]; then
  echo "  kernels to make: ${TO_MAKE[*]:-none}"
  [[ ${#TO_MAKE[@]} -eq 0 ]] || exit 3   # 3: new kernels, so the link would follow
fi

export OUTPUT CPU CACHE KEY
# One process a job, JOBS at once, the runtime set (the longest) first. Any failure stops the rest
# (exit 255) and fails the build.
for job in "${TO_MAKE[@]}"; do echo "$job $(job_mask "$job") $(job_files "$job")"; done \
  | xargs -r -P "$JOBS" -L 1 bash -c '
    set -euo pipefail
    job="$0" mask="$1"
    shift  # the rest are the files the job makes
    [[ $# -gt 0 ]] || { echo "  $job: no files listed" >&2; exit 255; }
    if [[ "$job" == runtime ]]; then "$OUTPUT/generate" "$CPU" "$mask" >/dev/null || exit 255
    else "$OUTPUT/generate_develop" "$CPU" "$mask" >/dev/null || exit 255; fi
    scratch="$CACHE/$KEY-$job-$mask.partial"
    rm -rf "$scratch"
    mkdir -p "$scratch"
    for file in "$@"; do
      for part in "$file.a" "$file.h"; do
        [[ -s "$CPU/$part" ]] || { echo "  $job: $part was not made" >&2; exit 255; }
        cp "$CPU/$part" "$scratch/"
      done
    done
    (cd "$scratch" && sha256sum -- * > SHA256SUMS)
    mv "$scratch" "$CACHE/$KEY-$job-$mask"
    echo "  $job ok"
  '

# Only this key's kernels are kept (a dry run deletes nothing).
[[ -n "${BUILD_DRY_RUN:-}" ]] || find "$CACHE" -mindepth 1 -maxdepth 1 ! -name "$KEY-*" -exec rm -rf {} +

# What the SIMD module includes: every develop variant, as Fotufilm's build.sh writes it.
python3 - "$CPU" <<'PY'
from pathlib import Path
import re
import sys
root = Path(sys.argv[1])
variants = sorted(int(p.stem.removeprefix('develop_'))
                  for p in root.glob('develop_*.a')
                  if re.fullmatch(r'develop_[0-9]+', p.stem))
if not variants:
    raise SystemExit('No develop kernels were generated.')
(root / 'fotufilm_wasm_variants.h').write_text(''.join(
    f'#include "develop_{v}.h"\n' for v in variants))
(root / 'fotufilm_wasm_variants.inc').write_text(''.join(
    f'case {v}: status = develop_{v}(FOTUFILM_DEVELOP_ARGUMENTS); break;\n'
    for v in variants))
PY
