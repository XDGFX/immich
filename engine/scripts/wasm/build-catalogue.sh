#!/bin/bash
# The film settings catalogue (web/public/profile), inside the wasm image: what Fotufilm's
# tools/build-web-profile.sh writes, less its wasm profile builder (builder.wasm, which needs the
# Swift wasm SDK and serves film settings and lens correction in the browser; not built yet).
# The browser's stock index reads catalogue.json.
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
echo "Wrote $OUT/catalogue.json."
