#!/bin/bash
# The browser engine, built inside the wasm image (engine/scripts/build-wasm.sh starts it). It
# follows Fotufilm's tools/build-wasm.sh step for step, writing the same files into
# engine/fotufilm/web/public (git-ignored by Fotufilm's .gitignore), except:
#   - packs come from engine-packs (engine/tools/packs), since the CLI's pack export is macOS-only;
#   - the raw decoder links the native portable codecs (our engine/scripts/wasm/build-raw.sh);
#   - the demo's scene, static fallback and test pages are not built (they need macOS's sips).
# No threads: the wasm is built without pthreads, so no cross-origin isolation is needed.
#
# Packs, kernels and the linked SIMD module are kept between builds while what makes them is
# unchanged (scripts/wasm/keys.sh lists it). BUILD_DRY_RUN=1 builds only the Swift tools and
# reports, for each, whether it would be kept or made again, then stops.
set -euo pipefail
source /opt/emsdk/emsdk_env.sh >/dev/null 2>&1
export PATH="/engine/scripts/wasm/shims:$PATH"
cd /engine/fotufilm
source /engine/scripts/wasm/keys.sh

OUTPUT=/engine/build/halide-wasm
PACK_SIZE="${FOTUFILM_WASM_PACK_SIZE:-1600x900}"
HALIDE_PREFIX=/opt/halide
mkdir -p "$OUTPUT" web/public
# Set at the end of a whole build; bundle-web.sh bundles nothing without it.
[[ -n "${BUILD_DRY_RUN:-}" ]] || rm -f web/public/.immich-build-complete
# Each phase's time, for the log (engine/README.md has a breakdown).
PHASE="" PHASE_START=$(date +%s) BUILD_START=$(date +%s)
phase() {
  local now
  now=$(date +%s)
  [[ -n "$PHASE" ]] && echo "[time] $PHASE: $((now - PHASE_START)) s"
  PHASE="$1" PHASE_START=$now
  [[ -n "$1" ]] && echo "$1…"
  return 0
}

phase "Building Fotufilm's CLI and engine-packs"
swift build -c release --product fotufilm --scratch-path /engine/build/swift-tools >/dev/null
swift build -c release --package-path /engine/tools/packs --scratch-path /engine/build/swift-packs >/dev/null
export FOTUFILM_CLI=/engine/build/swift-tools/release/fotufilm
export ENGINE_PACKS=/engine/build/swift-packs/release/engine-packs
CLI=/engine/scripts/wasm/fotufilm-cli

phase "Exporting stock packs at ${PACK_SIZE}"
# Exported again unless their key (keys.sh pack_inputs) is the one written when they last finished.
PACKS_KEY=$(pack_inputs | key)
KEEP_PACKS=""
[[ -f web/public/packs/.immich-key && "$(cat web/public/packs/.immich-key)" == "$PACKS_KEY" ]] && KEEP_PACKS=1
echo "  packs: key $PACKS_KEY, $([[ -n "$KEEP_PACKS" ]] && echo kept || echo to export)"
if [[ -n "${BUILD_DRY_RUN:-}" ]]; then
  # The kernels' report needs the masks, which the packs give: from the packs on disk, as they are.
  KEEP_PACKS=1
fi
mkdir -p web/public/packs
[[ -n "${BUILD_DRY_RUN:-}" ]] || rm -f web/public/packs/.immich-key
cp licenses/FILM-PROFILES.txt licenses/CC-BY-SA-4.0.txt web/public/packs/
[[ -n "$KEEP_PACKS" ]] || rm -f web/public/packs/*.pack web/public/packs/*.stages
INDEX="web/public/packs/index.json"
printf '[' > "$INDEX"
FIRST=1
MASKS=(1048576)
while IFS=$'\t' read -r id name format layered; do
  [[ -n "$id" ]] || continue
  if [[ -z "$KEEP_PACKS" ]]; then
    "$CLI" --dump-wasm-pack "web/public/packs/$id.pack" --stock "$id" --pack-size "$PACK_SIZE" >/dev/null
    if [[ "$layered" == true ]]; then
      "$CLI" --dump-wasm-pack "web/public/packs/$id.layered.pack" \
        --halation-model layered --stock "$id" --pack-size "$PACK_SIZE" >/dev/null
    fi
    "$CLI" --dump-wasm-stages "web/public/packs/$id.stages" --stock "$id" --pack-size "$PACK_SIZE" >/dev/null
  fi
  # The feature masks a pack's size ladder asks for (Fotufilm's tools/build-wasm.sh, unchanged).
  masks="$(python3 - "web/public/packs/$id.pack" "$layered" <<'PY'
import struct, sys
def ladder(path):
    b = open(path, 'rb').read()
    n = struct.unpack_from('<i', b, 24)[0]
    lut = struct.unpack_from('<i', b, 32)[0]
    masks = {struct.unpack_from('<i', b, 16)[0]}
    off = 40 + 4 * (n + 3 * lut)
    count = struct.unpack_from('<i', b, off)[0]
    off += 4
    for _ in range(count):
        edge, mask, seed, support, changed = struct.unpack_from('<iiIii', b, off)
        masks.add(mask)
        off += 20 + 8 * changed
    return b, off, masks
b, off, masks = ladder(sys.argv[1])
assert off == len(b), 'pack has trailing bytes'
if sys.argv[2] == 'true':
    b, off, layered = ladder(sys.argv[1].removesuffix('.pack') + '.layered.pack')
    clears = struct.unpack_from('<i', b, off + 4)[0]
    masks |= {m & ~clears for m in layered}
print(' '.join(str(m) for m in sorted(masks)))
PY
)"
  for mask in $masks; do MASKS+=("$mask"); done
  [[ $FIRST -eq 1 ]] || printf ',' >> "$INDEX"
  FIRST=0
  printf '{"id":"%s","name":"%s","layeredTransport":%s}' "$id" "$name" "$layered" >> "$INDEX"
  echo "  $id  masks $masks"
done < <("$CLI" --list-stock-capabilities)
printf ']' >> "$INDEX"
[[ -n "$KEEP_PACKS" ]] || python3 tools/export-web-media.py --pack-size "$PACK_SIZE" --cli "$CLI"
for mask in $(python3 -c 'import json; print(*json.load(open("web/public/packs/media/masks.json")))'); do
  MASKS+=("$mask")
done
MASKS=($(printf '%s\n' "${MASKS[@]}" | sort -un))
[[ -n "${BUILD_DRY_RUN:-}" ]] || echo "$PACKS_KEY" > web/public/packs/.immich-key

KERNELS_CHANGE=""
if [[ -n "${BUILD_DRY_RUN:-}" ]]; then
  status=0
  bash /engine/scripts/wasm/kernels.sh "$OUTPUT" "${MASKS[@]}" || status=$?
  [[ $status -eq 0 || $status -eq 3 ]] || exit $status
  [[ $status -eq 3 ]] && KERNELS_CHANGE=1
else

phase "Scene light for raw white balance"
"$CLI" --dump-web-scene web/public/packs/scene
cp THIRD_PARTY_NOTICES.md licenses/FILM-PROFILES.txt licenses/CC-BY-SA-4.0.txt web/public/packs/scene/
python3 - <<'PY'
import gzip, hashlib, json
from pathlib import Path
root = Path('web/public/packs/scene')
data = (root / 'geometry.f32').read_bytes()
catalog = json.loads((root / 'index.json').read_text())
catalog['geometrySHA256'] = hashlib.sha256(data).hexdigest()
(root / 'index.json').write_text(json.dumps(catalog, separators=(',', ':')) + '\n')
(root / 'geometry.spectra').write_bytes(gzip.compress(data, compresslevel=9, mtime=0))
(root / 'geometry.f32').unlink()
PY

phase "Film settings catalogue"
bash /engine/scripts/wasm/build-catalogue.sh

phase "Generating SIMD kernels for ${#MASKS[@]} feature masks"
bash /engine/scripts/wasm/kernels.sh "$OUTPUT" "${MASKS[@]}"
fi

phase "Linking the SIMD module"
# Linked again unless the key of what it is made from (keys.sh link_inputs) is a kept link's. Linked
# into a folder of its own and published whole, so an interrupted link leaves nothing half-written.
LINK=(em++ -std=c++17 -O3 web/engine/fotufilm_wasm_cpu.cpp \
  "$OUTPUT"/cpu/develop_*.a "$OUTPUT"/cpu/print_*.a "$OUTPUT"/cpu/plain_float.a "$OUTPUT"/cpu/transport.a \
  -I Sources/FotufilmHalide/include -I "$OUTPUT/cpu" \
  -msimd128 -sALLOW_MEMORY_GROWTH=1 \
  -sMODULARIZE=1 -sEXPORT_ES6=1 -sENVIRONMENT=web,worker \
  -sEXPORTED_RUNTIME_METHODS=ccall,cwrap,HEAPF32 \
  -sEXPORTED_FUNCTIONS=_fotufilm_wasm_transport,_fotufilm_wasm_control_count,_fotufilm_wasm_control_slot,_fotufilm_wasm_set_slot,_fotufilm_wasm_cpu_render,_fotufilm_wasm_set_film_tiles,_fotufilm_wasm_frame_size_slot,_fotufilm_wasm_set_exposure,_fotufilm_wasm_set_scene,_fotufilm_wasm_set_white_balance,_fotufilm_wasm_set_grain,_fotufilm_wasm_configuration_count,_fotufilm_wasm_lut_count,_malloc,_free)
CPU="$OUTPUT/cpu"
if [[ -n "$KERNELS_CHANGE" ]]; then
  echo "  link: to link (its kernels change)"
  exit 0
fi
LINK_KEY=$(link_inputs | key)
LINKED="$OUTPUT/link-cache/$LINK_KEY"
LINK_GOOD=""
[[ -f "$LINKED/SHA256SUMS" ]] && (cd "$LINKED" && sha256sum --quiet -c SHA256SUMS) >/dev/null 2>&1 && LINK_GOOD=1
echo "  link: key $LINK_KEY, $([[ -n "$LINK_GOOD" ]] && echo kept || echo to link)"
[[ -n "${BUILD_DRY_RUN:-}" ]] && exit 0
if [[ -z "$LINK_GOOD" ]]; then
  rm -rf "$OUTPUT/link-cache"
  mkdir -p "$LINKED.partial"
  # wasm-opt holds the whole module (85 MB, the 49 develop variants) as its IR, about 9.5 GB; four
  # cores rather than every one keep its peak under the 10 GB the container has (measured 9.67 GB).
  BINARYEN_CORES="${BINARYEN_CORES:-4}" "${LINK[@]}" -o "$LINKED.partial/fotufilm.mjs"
  (cd "$LINKED.partial" && [[ -s fotufilm.mjs && -s fotufilm.wasm ]] && sha256sum fotufilm.mjs fotufilm.wasm > SHA256SUMS)
  mv "$LINKED.partial" "$LINKED"
fi
for file in fotufilm.mjs fotufilm.wasm; do
  cp "$LINKED/$file" "web/public/.$file.partial"
  mv "web/public/.$file.partial" "web/public/$file"
done

phase "Building the WebGPU module"
FOTUFILM_WEBGPU_HALIDE=/opt/halide-webgpu EMSDK_ROOT=/opt/emsdk bash tools/build-webgpu-wasm.sh "$OUTPUT"

phase "Building the scene pass"
# Our scene pass (Immich/Detail.h) for the browser, in a module of its own: kept while its key
# (keys.sh detail_inputs) is the one written when it was last built.
DETAIL_FLAGS=(-std=c++17 -O2 -I"$HALIDE_PREFIX/include" -ISources/FotufilmHalide/include -ISources/FotufilmHalide)
DETAIL_KEY=$(detail_inputs | key)
DETAIL_OUT=web/public/immich
if [[ -f "$DETAIL_OUT/.immich-key" && "$(cat "$DETAIL_OUT/.immich-key")" == "$DETAIL_KEY" ]]; then
  echo "  scene pass: key $DETAIL_KEY, kept"
else
  echo "  scene pass: key $DETAIL_KEY, to build"
  rm -rf "$DETAIL_OUT" "$OUTPUT/detail"
  mkdir -p "$DETAIL_OUT" "$OUTPUT/detail"
  clang++ "${DETAIL_FLAGS[@]}" /engine/scripts/wasm/generate_detail.cpp -L"$HALIDE_PREFIX/lib" -lHalide \
    -Wl,-rpath,"$HALIDE_PREFIX/lib" -o "$OUTPUT/detail/generate"
  "$OUTPUT/detail/generate" "$OUTPUT/detail"
  # -fexceptions: a malformed masks blob is refused (Immich/Masks.h throws), not an abort.
  em++ -std=c++17 -O3 -msimd128 -ffp-contract=off -fexceptions -ISources/FotufilmHalide -I"$OUTPUT/detail" \
    -I"$HALIDE_PREFIX/include" /engine/web/wasm/detail_wasm.cpp "$OUTPUT/detail/immich_detail.a" \
    "$OUTPUT/detail/immich_detail_denoise.a" "$OUTPUT/detail/immich_detail_from.a" "$OUTPUT/detail/immich_geometry.a" \
    -sALLOW_MEMORY_GROWTH=1 -sMAXIMUM_MEMORY=4GB -sMODULARIZE=1 -sEXPORT_ES6=1 -sENVIRONMENT=worker \
    -sEXPORTED_FUNCTIONS=_detail_plan,_detail_grids,_detail_rows,_detail_finish,_detail_keep,_detail_use,_detail_drop,_detail_noise_reach,_detail_run,_detail_denoise,_detail_run_from,_geometry_run,_malloc,_free \
    -sEXPORTED_RUNTIME_METHODS=HEAPF32,HEAPF64 -o "$DETAIL_OUT/detail.mjs"
  echo "$DETAIL_KEY" > "$DETAIL_OUT/.immich-key"
fi
# Lensfun's converted data (the lensfun stage), loaded per maker by the bundle; CC BY-SA 3.0.
rm -rf web/public/lensfun && cp -R /opt/lensfun web/public/lensfun

phase "Building the decoders"
# The HDR decoder first: the raw and photo decoder links its libultrahdr.
EMSDK_ROOT=/opt/emsdk bash tools/build-hdr-wasm.sh
bash /engine/scripts/wasm/build-raw.sh

phase ""
echo "$PACKS_KEY $LINK_KEY" > web/public/.immich-build-complete
echo "[time] the whole build: $(( $(date +%s) - BUILD_START )) s"
echo
echo "Wrote engine/fotufilm/web/public: fotufilm.{mjs,wasm}, fotufilm-webgpu.{mjs,wasm}, $(ls web/public/packs/*.pack | wc -l | tr -d ' ') packs, raw/, hdr/."
