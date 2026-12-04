#!/bin/bash
# The film profile builder and the film settings catalogue (web/public/profile), inside the wasm
# image: what Fotufilm's tools/build-web-profile.sh writes. builder.wasm solves a film's profile in
# the browser for a film setting (halation) with the same Swift code the Linux host runs; the
# browser's stock index reads catalogue.json. (Kept under its old name: build.sh calls it.)
set -euo pipefail
cd /engine/fotufilm
swift build -c release --product fotufilm-web-profile --scratch-path /engine/build/swift-tools >/dev/null
OUT=web/public/profile
rm -rf "$OUT" && mkdir -p "$OUT/stocks" "$OUT/cameras"
cp Sources/FotufilmCore/Resources/rec2020-reflectance-prior.coeff "$OUT/"
cp Sources/FotufilmCore/Stocks/*.json "$OUT/stocks/"
cp licenses/FILM-PROFILES.txt licenses/CC-BY-SA-4.0.txt "$OUT/"
cp Sources/FotufilmCore/CameraProfiles/*.json Sources/FotufilmCore/CameraProfiles/LICENSE "$OUT/cameras/"
python3 - <<'PY'
from pathlib import Path
import json, subprocess
root = Path('web/public/profile')
definitions = {p.stem: json.loads(p.read_text()) for p in (root / 'stocks').glob('*.json')}
catalogue = subprocess.check_output(['/engine/build/swift-tools/release/fotufilm-web-profile', '--catalogue'],
    input=json.dumps(definitions).encode())
(root / 'catalogue.json').write_bytes(catalogue)
cameras = []
for record in sorted((root / 'cameras').glob('*.json')):
    header = json.loads(record.read_text()).get('header', {})
    make, model = header.get('manufacturer', '').strip(), header.get('model', '').strip()
    if make and model:
        cameras.append({'make': make, 'model': model, 'file': f'cameras/{record.name}'})
(root / 'cameras.json').write_text(json.dumps(cameras, separators=(',', ':')) + '\n')
PY
swift build -c release --swift-sdk swift-6.3.3-RELEASE_wasm --scratch-path /engine/build/swift-wasm \
  --product fotufilm-web-profile -Xswiftc -Xclang-linker -Xswiftc -mexec-model=reactor >/dev/null
BIN="$(swift build -c release --swift-sdk swift-6.3.3-RELEASE_wasm --scratch-path /engine/build/swift-wasm --show-bin-path)"
/opt/emsdk/upstream/bin/wasm-opt --strip-debug --strip-dwarf --strip-producers \
  "$BIN/fotufilm-web-profile.wasm" -o "$OUT/builder.wasm"
python3 - <<'PY'
from pathlib import Path
import hashlib, json
root = Path('web/public/profile')
assets = [p for p in root.rglob('*') if p.is_file() and p.name != 'index.json']
manifest = {str(p.relative_to(root)): hashlib.sha256(p.read_bytes()).hexdigest() for p in sorted(assets)}
(root / 'index.json').write_text(json.dumps(manifest, separators=(',', ':')) + '\n')
print('Browser profile builder:', (root / 'builder.wasm').stat().st_size, 'bytes')
PY
echo "Wrote $OUT/catalogue.json and $OUT/builder.wasm."
