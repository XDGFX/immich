#!/bin/bash
# The SIMD kernels for build.sh, inside the wasm image: what Fotufilm's generator writes for a list
# of feature masks (fotufilm/tools/generate_halide_wasm_cpu.cpp), into OUTPUT/cpu, made one variant
# per process, and kept between builds while nothing that makes them changes.
#
#   kernels.sh OUTPUT MASK...        # KERNEL_JOBS processes at once (1); KERNELS_DRY_RUN=1 only reports
#
# - One variant a process: Halide names some arguments with a counter that runs on through a
#   process, so a variant compiled after others differs (in names only) from one compiled alone.
#   Compiled alone, each is the same whenever and wherever it is made, so a kept one is the one a
#   fresh build would make.
# - Fotufilm's generator, given only the first mask, makes that variant with Halide's runtime and the
#   flexible, print, plain and transport modules; scripts/wasm/generate_develop.cpp makes each other
#   variant without the runtime, as Fotufilm's generator does after its first.
# - The key: every file of the Halide pipeline (Sources/FotufilmHalide), both generators' sources and
#   how they are compiled, Halide's library and header, the compiler's version, the output path
#   (headers name it), and per job its variant and the mask it is made from (the pipeline is built
#   from the mask's features). A kept kernel is used only when all of that matches exactly.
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

clang++ "${GENERATOR_FLAGS[@]}" tools/generate_halide_wasm_cpu.cpp -o "$OUTPUT/generate"
clang++ "${GENERATOR_FLAGS[@]}" /engine/scripts/wasm/generate_develop.cpp -o "$OUTPUT/generate_develop"

KEY=$( {
  find Sources/FotufilmHalide -type f -print0 | LC_ALL=C sort -z | xargs -0 sha256sum
  sha256sum tools/generate_halide_wasm_cpu.cpp /engine/scripts/wasm/generate_develop.cpp
  sha256sum "$HALIDE_PREFIX"/lib/libHalide.so* "$HALIDE_PREFIX"/include/Halide.h
  clang++ --version
  echo "${GENERATOR_FLAGS[*]} output=$CPU"
} | sha256sum | cut -c1-32)

# Each variant once, with the first mask that asks for it; the first mask's variant carries the runtime.
declare -A MASK_OF=()
ORDER=()
while read -r mask variant; do
  [[ -n "${MASK_OF[$variant]:-}" ]] && continue
  MASK_OF[$variant]=$mask
  ORDER+=("$variant")
done < <("$OUTPUT/generate_develop" --variants "${MASKS[@]}")
FIRST="${ORDER[0]}"
RUNTIME_FILES=("develop_$FIRST" develop_flexible develop_flexible_annular print_0 print_1 print_2 print_3 plain_float transport)

# A job is `runtime` or a variant, kept in a folder of its own named for it and its mask.
kept_at() { if [[ "$1" == runtime ]]; then echo "$CACHE/$KEY-runtime-${MASK_OF[$FIRST]}"; else echo "$CACHE/$KEY-$1-${MASK_OF[$1]}"; fi; }

rm -rf "$CPU"
mkdir -p "$CPU" "$CACHE"
JOBS_TO_RUN=()
HITS=0
for job in runtime "${ORDER[@]:1}"; do
  if [[ -d "$(kept_at "$job")" ]]; then
    HITS=$((HITS + 1))
    [[ -n "${KERNELS_DRY_RUN:-}" ]] || cp "$(kept_at "$job")"/* "$CPU/"
  else
    JOBS_TO_RUN+=("$job")
  fi
done
echo "  key $KEY: ${#ORDER[@]} develop variants and the runtime set; $HITS kept, ${#JOBS_TO_RUN[@]} to make"
if [[ -n "${KERNELS_DRY_RUN:-}" ]]; then
  printf '  to make: %s\n' "${JOBS_TO_RUN[*]:-nothing}"
  exit 0
fi

export OUTPUT CPU CACHE KEY
export RUNTIME_FILES_LIST="${RUNTIME_FILES[*]}"
# One process a job, JOBS at once, the runtime set (the longest) first. A job's files are kept only
# once whole: written beside, then moved into place.
for job in "${JOBS_TO_RUN[@]}"; do
  if [[ "$job" == runtime ]]; then echo "runtime ${MASK_OF[$FIRST]}"; else echo "$job ${MASK_OF[$job]}"; fi
done | xargs -r -P "$JOBS" -L 1 bash -c '
  job="$0" mask="$1"
  if [[ "$job" == runtime ]]; then "$OUTPUT/generate" "$CPU" "$mask" >/dev/null; files="$RUNTIME_FILES_LIST"
  else "$OUTPUT/generate_develop" "$CPU" "$mask" >/dev/null; files="develop_$job"; fi
  scratch="$CACHE/$KEY-$job-$mask.partial"
  rm -rf "$scratch"; mkdir -p "$scratch"
  for file in $files; do cp "$CPU/$file.a" "$CPU/$file.h" "$scratch/"; done
  mv "$scratch" "$CACHE/$KEY-$job-$mask"
  echo "  $job ok"
'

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
