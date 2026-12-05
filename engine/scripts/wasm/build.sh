#!/bin/bash
# The browser engine, built inside the wasm image (engine/scripts/build-wasm.sh starts it). It
# follows Fotufilm's tools/build-wasm.sh step for step, writing the same files into
# engine/fotufilm/web/public (git-ignored by Fotufilm's .gitignore), except:
#   - packs come from engine-packs (engine/tools/packs), since the CLI's pack export is macOS-only;
#   - the raw decoder links the native portable codecs (our engine/scripts/wasm/build-raw.sh);
#   - the demo's scene, static fallback and test pages are not built (they need macOS's sips).
# No threads: the wasm is built without pthreads, so no cross-origin isolation is needed.
set -euo pipefail
source /opt/emsdk/emsdk_env.sh >/dev/null 2>&1
export PATH="/engine/scripts/wasm/shims:$PATH"
cd /engine/fotufilm

OUTPUT=/engine/build/halide-wasm
PACK_SIZE="${FOTUFILM_WASM_PACK_SIZE:-1600x900}"
HALIDE_PREFIX=/opt/halide
mkdir -p "$OUTPUT" web/public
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
# Exported again only when what exports them changed: the CLI and engine-packs as built, the
# media exporter, the pack size and this step of this script. Their key is kept beside the packs.
PACKS_KEY=$( {
  sha256sum "$FOTUFILM_CLI" "$ENGINE_PACKS" "$CLI" tools/export-web-media.py
  echo "$PACK_SIZE"
  sed -n '/^phase "Exporting stock packs/,/^phase "Scene light/p' "$0"
} | sha256sum | cut -c1-32)
KEEP_PACKS=""
[[ -f web/public/packs/.immich-key && "$(cat web/public/packs/.immich-key)" == "$PACKS_KEY" ]] && KEEP_PACKS=1
[[ -n "$KEEP_PACKS" ]] && echo "  unchanged ($PACKS_KEY): kept"
mkdir -p web/public/packs
rm -f web/public/packs/.immich-key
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
echo "$PACKS_KEY" > web/public/packs/.immich-key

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

phase "Linking the SIMD module"
# Linked again only when something it is made from changed: every kernel, its C++ source and the
# headers it includes, Emscripten's version and this command (kept with its key beside the kernels).
LINK=(em++ -std=c++17 -O3 web/engine/fotufilm_wasm_cpu.cpp \
  "$OUTPUT"/cpu/develop_*.a "$OUTPUT"/cpu/print_*.a "$OUTPUT"/cpu/plain_float.a "$OUTPUT"/cpu/transport.a \
  -I Sources/FotufilmHalide/include -I "$OUTPUT/cpu" \
  -msimd128 -sALLOW_MEMORY_GROWTH=1 \
  -sMODULARIZE=1 -sEXPORT_ES6=1 -sENVIRONMENT=web,worker \
  -sEXPORTED_RUNTIME_METHODS=ccall,cwrap,HEAPF32 \
  -sEXPORTED_FUNCTIONS=_fotufilm_wasm_transport,_fotufilm_wasm_control_count,_fotufilm_wasm_control_slot,_fotufilm_wasm_set_slot,_fotufilm_wasm_cpu_render,_fotufilm_wasm_set_film_tiles,_fotufilm_wasm_frame_size_slot,_fotufilm_wasm_set_exposure,_fotufilm_wasm_set_scene,_fotufilm_wasm_set_white_balance,_fotufilm_wasm_set_grain,_fotufilm_wasm_configuration_count,_fotufilm_wasm_lut_count,_malloc,_free \
  -o web/public/fotufilm.mjs)
LINK_KEY=$( {
  sha256sum "$OUTPUT"/cpu/*.a "$OUTPUT"/cpu/*.h "$OUTPUT"/cpu/*.inc web/engine/fotufilm_wasm_cpu.cpp
  find Sources/FotufilmHalide/include -type f -print0 | LC_ALL=C sort -z | xargs -0 sha256sum
  em++ --version
  echo "${LINK[*]}"
} | sha256sum | cut -c1-32)
LINKED="$OUTPUT/link-cache/$LINK_KEY"
if [[ -f "$LINKED/fotufilm.wasm" ]]; then
  echo "  unchanged ($LINK_KEY): kept"
  cp "$LINKED/fotufilm.mjs" "$LINKED/fotufilm.wasm" web/public/
else
  "${LINK[@]}"
  rm -rf "$OUTPUT/link-cache"
  mkdir -p "$LINKED.partial"
  cp web/public/fotufilm.mjs web/public/fotufilm.wasm "$LINKED.partial/"
  mv "$LINKED.partial" "$LINKED"
fi

phase "Building the WebGPU module"
FOTUFILM_WEBGPU_HALIDE=/opt/halide-webgpu EMSDK_ROOT=/opt/emsdk bash tools/build-webgpu-wasm.sh "$OUTPUT"

phase "Building the decoders"
# The HDR decoder first: the raw and photo decoder links its libultrahdr.
EMSDK_ROOT=/opt/emsdk bash tools/build-hdr-wasm.sh
bash /engine/scripts/wasm/build-raw.sh

phase ""
echo "[time] the whole build: $(( $(date +%s) - BUILD_START )) s"
echo
echo "Wrote engine/fotufilm/web/public: fotufilm.{mjs,wasm}, fotufilm-webgpu.{mjs,wasm}, $(ls web/public/packs/*.pack | wc -l | tr -d ' ') packs, raw/, hdr/."
