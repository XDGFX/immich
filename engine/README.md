# Engine

The photo engine every edit renders through (ADR 0001): Fotufilm's engine, copied in once, with
two hooks for stages of our own and engine input fixes 1–7
(`docs/research/raw-and-jpeg-input-processing.md`). It builds for the browser (wasm with WebGPU,
and a SIMD CPU fallback, in workers) and for arm64 Linux (Fotufilm's C host library, for
`immich-render`). Builds run in arm64 Linux containers; nothing here needs Xcode.

None of the build output is committed, and the web app and server build and test without it.

## Layout

| Path | What |
|---|---|
| `fotufilm/` | Fotufilm at upstream `98f36ef8` (DhaliwalX/fotufilm-engine, 2 Dec 2026), without its other apps, docs, CI and branding. Licence files are verbatim. Changed files say so at the top or at the change (Apache-2.0 §4(b)); see "Changes to Fotufilm" below. |
| `fotufilm/Sources/FotufilmHalide/Immich/Hooks.h` | The two hooks (ours). |
| `fotufilm/Sources/FotufilmHalide/Immich/Stages.h` | Our per-pixel stages behind them: calibration, Contrast, Whites and Blacks before the film; grain after the print; the tone curve, HSL, the black-and-white mix, split toning and the vignette after a black-and-white film's channels are averaged (ours). |
| `fotufilm/Sources/FotufilmHalide/Immich/Geometry.h`, `GeometryHost.cpp` | The geometry stage: lens correction (a radius table), the manual lens vignette, turns, mirror, straighten and crop in one resample, before everything else (ours). Planned by `request/geometry.mjs`; lens data as one radial model (`request/lens-model.mjs`) from a raw's own tags (`lens-builtin.mjs`), an Adobe lens profile (`lens-adobe.mjs`, read by `render/lens-profiles.mjs`) or a Lensfun lens (`lens-lensfun.mjs`). |
| `tools/lensfun/` | Lensfun's database converted to our JSON at a pinned commit (the `lensfun` Dockerfile stage); shipped in `immich-render` and the browser bundle, CC BY-SA 3.0 (`THIRD_PARTY_NOTICES.md`). The LGPL library is never linked. |
| `fotufilm/Sources/FotufilmHalide/Immich/Detail.h`, `DetailPlan.h`, `DetailHost.cpp` | The scene pass: our stages that read neighbouring pixels (noise reduction, texture, clarity, dehaze, sharpening, the Effects panel's halation), run by each host on the scene before Fotufilm's kernels. Not included by them (ours). |
| `request/` | The engine request: the contract (`README.md`), its schema, examples, the parity set, and `engine-request.mjs`, which both hosts render a request through (ours). |
| `render/` | `immich-render`: the Node server, its Node-API addon and its PNG writer (ours). |
| `fotufilm/Sources/CFotufilmCodecs/Immich*.{hpp,cpp}` | Input fixes 1, 2, 4, 5 and 6, and the camera profile stage `ImmichCameraProfile` (ours). |
| `render/camera-profiles.mjs` | Reads Adobe's camera profiles (DCPs, the Adobe Color look) from immich-render's profiles folder and writes the blob both hosts read (ours). |
| `scripts/select-profiles.mjs` | Copies the profiles a library's cameras need out of a Camera Raw folder into a profiles folder (ours). |
| `docker/Dockerfile` | Toolchain images `codecs`, `linux`, `wasm`, and the `render` image (`immich-render`). Every pin is here. |
| `scripts/` | Build and test commands (below). `scripts/wasm/` runs inside the `wasm` image. |
| `tools/packs/` | `engine-packs`: Fotufilm's pack and stage export, for Linux (ours, over Fotufilm's package). |
| `web/` | The browser entry the web app loads (`immich-engine.js`), the scene pass's worker and its wasm adapter (`scene-pass*.js`, `wasm/detail_wasm.cpp`), a film's halation (`film-halation.js`) and the bundler. |
| `test/` | Input-fix tests (`input-fixes/`), host tests and the render driver (`host/`), our stages' second implementation and cases (`stages/`). |
| `fixtures/manifest.json` | The originals the tests use: share path, the library file's hash, how it is scrubbed (exiftool arguments, and tags zeroed in place) and the scrubbed file's size and SHA-256. The files are never committed. |
| `goldens/` | The golden set per process version (`sets.mjs`), its manifests (`pv1.json`, the host's; `pv1-render.json`, immich-render's 16-bit ones), and a record per golden (`records/pv1/`, "Golden renders" below). The PNGs are never committed. |

## Commands

All from the repo root. Docker (OrbStack) and Node are the only host tools.

```sh
# Originals (and goldens) into ~/.cache/immich-engine-fixtures (or $IMMICH_ENGINE_FIXTURES).
# The share is only read. On this Mac the share is /Volumes/tjuta; on uluru it is mounted elsewhere.
# --photos scrubs each copy with exiftool (13.55 made the manifest) and checks the result's hash; if
# another exiftool scrubs to other bytes it says so, and --originals takes them from a store instead.
# A store is any directory or mounted path.
node engine/scripts/fixtures.mjs fetch --photos /Volumes/tjuta --goldens <store>
node engine/scripts/fixtures.mjs fetch --originals <store> --goldens <store>
node engine/scripts/fixtures.mjs store-originals <store>   # keep the scrubbed originals
node engine/scripts/fixtures.mjs store-goldens <store>     # keep approved goldens (pv1 and pv1-render)

engine/scripts/test-input-fixes.sh      # fixes 1, 2, 4, 5, 6 at the codecs' C boundary (codecs image)
engine/scripts/build-linux.sh           # libFotufilmHost.so + render + host_test → engine/build/linux
engine/scripts/test-host.sh             # fixes 3 and 7 through fotufilm.h
engine/scripts/test-camera-profile.sh   # the camera profile stage against the DNG specification (synthetic profiles); --mutations: each of 11 broken copies must fail
engine/scripts/test-stages.sh           # our stages and the scene pass against a second implementation; --mutations: each of 31 broken copies must fail
engine/scripts/test-geometry.sh         # the geometry stage against a second implementation, whole and in pieces; --mutations: each of 9 must fail
node engine/scripts/goldens.mjs check   # golden renders against their records, process version 1
node engine/scripts/goldens.mjs approve 1   # (re)write goldens and records: only before process version 1 first deploys
node engine/scripts/recreate-golden.mjs NAME   # a golden's PNG made again from its record, at its commit
node engine/scripts/test-render.mjs     # immich-render: tone curves at stated points, 16-bit goldens
node engine/scripts/test-render.mjs approve   # (re)write the 16-bit goldens, under the same rule

engine/scripts/build-wasm.sh            # browser engine → engine/fotufilm/web/public, bundle → web/static/engine
engine/scripts/test-web-page.sh         # web build, then /utilities/engine renders an original (Playwright)
node engine/scripts/test-webgpu-gate.mjs    # Fotufilm's WebGPU-versus-CPU gate, Playwright's Chromium

node --test engine/request/*.test.mjs engine/render/*.test.mjs engine/scripts/*.test.mjs engine/test/camera-profile/*.test.mjs engine/test/stages/*.test.mjs engine/web/*.test.mjs engine/tools/lensfun/*.test.mjs  # translator, immich-render's API, sizes, PNG writer and profiles, fixtures, profile selection, the stages' reference, the scene pass's tiling

# A profiles folder for immich-render: only what the library's cameras need, out of Camera Raw's
# (the camera list from Immich's EXIF table; the query is in the script). Never into the repo.
node engine/scripts/select-profiles.mjs --from "/Library/Application Support/Adobe/CameraRaw" --to ~/profiles --cameras cameras.tsv
engine/scripts/render.sh build              # immich-render's image (engine/render/README.md)
node engine/scripts/test-parity.mjs         # browser build (WebGPU and SIMD) against the real immich-render, full size
#   --only NAME   one case;  --keep   leave the container running;  --reuse   use the running one, if built from this tree
#   --original PATH --request JSON   one ad-hoc case
```

Run the parity test whenever kernels, decoders, the request translator, the camera profile stage or
the Lensfun pin change. A Lensfun golden records the commit its data came from (`lensfunCommit` in
`goldens/pv1.json`): `goldens.mjs check` refuses data of another commit, and `test-parity.mjs`
refuses to start unless the bundle's data, the Dockerfile's `LENSFUN_COMMIT` and the goldens' agree. The golden set's camera profile cases (Adobe Standard and Adobe Color on
the D3200, GH5 and 1100D raws) need Adobe's Camera Raw folder (this Mac's, or
`IMMICH_CAMERA_RAW`): `goldens.mjs` and `test-parity.mjs` fail, naming it, when it is missing.
What they derive from it (blobs, a selection) goes to a temporary folder outside the repository
and is removed afterwards; the parity test's container reads a folder `select-profiles.mjs` made.
It fails if any sample of any case is more than one 8-bit level apart, and it checks that Immich's
thumbnail code keeps the colour of a real render.

The browser runs in Playwright's own Chromium. The flags that give it a WebGPU adapter (Apple
Metal on this Mac, headless) are `--enable-unsafe-webgpu --ignore-gpu-blocklist --enable-gpu`;
the WebGPU gate, the parity test and the check page's spec launch it with them.

A cold `build-wasm.sh` takes about 1.4 hours here (it gives its container 10 GB of OrbStack's 12); each phase's time is in its
log (`[time]` lines). Measured: pack export 17 min, the 49 SIMD develop variants (81 feature masks)
30 min one process at a time, linking the SIMD module with `wasm-opt` 22 min, the rest 5 min. A
rebuild keeps what has not changed, each keyed on everything that makes it: the packs (the CLI and
engine-packs as built, the pack size, the exporter), each kernel (`scripts/wasm/kernels.sh`: every
file the generators include, as `clang++ -MM` lists them, the generators, Halide, the compiler, the
variant and its mask), the linked module (every kernel, its source and Emscripten) and the scene
pass's module (what its generator and adapter include). With only JavaScript, decoders, packs or
the scene pass changed, the kernels and the link are kept: about 2 minutes plus whatever did
change. Kernels are
made one variant a process, which makes each the same however it is built (checked: three builds,
one with two processes at once, gave byte-identical kernels), and one process at a time, since
one peaks at 3.6 GB and two overran 8 GB. The bundle is about 1.5 GB, almost all of it film packs
and their output-media deltas.

The first image build compiles two Halides and downloads LLVM (1.7 GB). `IMMICH_ENGINE_LLVM_URL`
may point `docker.sh` at a local copy of the same release; its checksum is still checked.

## Golden renders

Decided 6 Dec 2026. The golden PNGs stay out of git: about 80 MB, and more with every approval. The
repository keeps a record of each golden in `goldens/records/pv<N>/NAME.json`, of tens of kB, written
by `goldens.mjs approve` (`scripts/golden-record.mjs`).

**What a record holds:**
- **The recipe.** The original, by its fixture name and the SHA-256 in `fixtures/manifest.json`; the
  full engine request and the long edge; and how it was rendered. That means the engine commit (with
  `+changes` if `engine/` had uncommitted changes), the engine's source hash (`render.sh source`), the
  platform (linux/arm64) and the renderer (`test/host/render.cpp`, an 8-bit RGB PNG).
- **The exact hash.** SHA-256 of the decoded pixels as 16-bit RGB samples, little-endian, row by
  row. An 8-bit render's samples are multiplied by 257, so 257 is one 8-bit level everywhere below.
- **A fingerprint, per channel:**
  - a 256-bin histogram;
  - the mean;
  - the 1st, 5th, 50th, 95th and 99th percentiles;
  - the means of a 32 × 32 grid of tiles (tile (i, j) covers columns ⌊i·w/32⌋ to ⌊(i+1)·w/32⌋ and
    rows likewise).

**What `goldens.mjs check` does.** It renders every golden.
- **Pixels hash as recorded:** the golden passes.
- **Pixels don't match:** it reports how far and where they moved: the largest percentile shift per
  channel, and the worst tiles with their column, row and shift.
  - **PNG in the local cache** (`~/.cache/immich-engine-fixtures/goldens/pv<N>/`): it also compares
    sample by sample, and that decides. The golden passes within one 8-bit level, as approval does,
    and fails beyond.
  - **No cached PNG:** the fingerprint decides, under the same tolerance. A render whose every sample
    is within one level always passes. One that moves only a few samples past it, but no percentile
    or tile mean, can pass too. That is the price of keeping no pixels; recreate the PNG to look
    closer.

**Approval** writes the records and `pv<N>.json`, and keeps the PNGs in the local cache.
`goldens.mjs records N --commit C --source H` writes records from PNGs already in the cache, for
goldens approved before records existed. The 76 of process version 1 were approved at `887393c5b`,
source `782462715729d608`.

**Recreation.** `scripts/recreate-golden.mjs NAME` makes a golden's PNG again from its record:
1. it checks out the recorded commit in a temporary git worktree;
2. it builds the Linux host there (`build-linux.sh`);
3. it renders the golden with that commit's own request translator and render driver;
4. it says whether the pixels hash as recorded, and writes the PNG to `build/goldens/recreated/`.

The fixture photos were chosen by Cal to be public (AGENTS.md), so their renders and data derived
from their pixels, like these fingerprints, may be committed. Their originals and metadata may not.

## Browsers

Checked 8 Dec 2026 (`web/test/engine/darkroom-raw.spec.ts` runs a raw in both). Firefox here is
Playwright's, which is Nightly (157); release Firefox has not been shown on WebGPU yet.
- **Chromium, Safari and Firefox develop on WebGPU.** No kernel binds more than 8 storage buffers,
  WebGPU's default per shader stage, so any adapter can build them. `web/bundle.mjs` checks the
  built module against `WEBGPU_STORAGE_BUFFERS` (`fotufilm/web/src/runtime-assets.js`), and an
  adapter that allowed fewer would send the engine to the CPU before it loads the module.
  - The film's inhibition kernels bound 10 until December 2026 (Firefox 157 allows 9): the
    monochrome kernel compiled a donor layer it never uses, the film and donor curves were two
    tables, and the donor's released value was a frame of its own.
  - Headless Firefox offers no adapter on this Mac, so the engine config runs Firefox headed.
- **Chromium and Safari:** Display P3 canvases; the engine renders Display P3.
- **Firefox:** no Display P3 canvases. An 8-bit render is sRGB, encoded by the developer
  (`immich-engine.js` `render`, which names the colour space it returns); the app draws it, names
  the film panel's patches and labels the scopes in that space. Its clipped highlights differ
  slightly from Display P3 converted afterwards (`web/test/engine/engine-color-space.spec.ts`).
- **Fotufilm's own Metal host is not checked here.** Changes to the shared Halide pipeline are
  proved on the hosts we ship (WebGPU, wasm SIMD, `immich-render` on Linux: goldens and parity),
  not on Metal. This Mac has no Xcode (so no XCTest; its Command Line Tools' SwiftPM fails to load),
  and no macOS Halide, without which Fotufilm's Metal tests skip. A check would need a macOS Halide
  of the pinned LLVM and `fotufilm/tools/benchmark-native-metal.sh` changed to write its output, run
  before and after on one frame pack.
- **Any browser:** the editor needs a secure context (HTTPS, or `localhost`). Elsewhere the darkroom
  says so and shows the photo unedited (`EngineInsecureContextError`).
- **Whether the GPU took over** is said on the page's console, once a session: `[engine] the GPU is
  ready…`, or `[engine] developing on the CPU: <why>` (no WebGPU, no JSPI, too few storage buffers,
  the engine failed to start), or `[engine] <stock> develops on the CPU: <why>` for a film the WebGPU
  kernels cannot develop (Layered halation, the legacy annular halation). A session's first frames
  are drawn on the CPU while the GPU warms up; the preview is drawn again once it is.
- **On a deployed server** (opt-in, after each deploy): `engine/scripts/check-production.mjs` opens
  the darkroom on a running Immich, the build its image serves, and fails unless the preview reaches
  WebGPU within 60 s with no input. Credentials come on stdin, never on the command line:
  `ssh <host> cat <admin.json> | node engine/scripts/check-production.mjs --asset <id> [--base
  http://127.0.0.1:2283] [--browser firefox]`. Chromium is the default; Firefox runs headed.

## How the web app loads the engine

`engine/scripts/build-wasm.sh` bundles `engine/web/immich-engine.js` with Fotufilm's browser engine
and its runtime assets into `web/static/engine/` (git-ignored, and ignored by the web app's
Prettier and ESLint), served at `/engine/`. The web app imports it at runtime through
`web/src/lib/engine/engine.ts` (`loadEngine()`); without a build that rejects with
`EngineUnavailableError`. `/utilities/engine` is a check page (no menu entry) that renders an
original with a film.

The API is `ENGINE_API_VERSION` 3, listed in `request/README.md`: `render(session, image,
request, { maxEdge })` takes the engine request, and `setCameraProfile(image, name, blob)` gives an
opened original the camera profile blob immich-render serves. Developing runs in a worker; `backend` is
`webgpu`, or `simd` for the CPU. The engine also logs `[engine] developing on WebGPU` (or `on the
CPU (wasm simd)`) to the console whenever the path changes. No threads: no cross-origin isolation
is needed.

A film's pack is fetched when a render first uses it. A page load fetches the bundle's script,
the two wasm modules (55 MB SIMD, 27 MB WebGPU) when the engine starts, the stock index and, for
the WebGPU warm-up, two films' packs. The whole bundle is about 1.5 GB on disk, and Immich's image
build copies whatever `web/static/engine` holds into the web build (see the hand-off notes).

## Browser and Linux parity

Both hosts run the same kernels on the same configuration, so they agree only if they hand the
kernels the same numbers. `request/engine-request.mjs` turns a request into Fotufilm's edit for
either host; the Linux host's choices that used to differ from the browser's now follow the browser's
(`FilmEngineInvocation.immichSizeLadder`, set by the C host):

- an unstated medium is the film's own (`PrintPaper.default`), as the browser's base pack;
- the gauge is the film's own, not the camera sensor's;
- spatial slots are solved at the browser pack's nearest size rung (3% apart), with the frame's
  own size only in the frame-size slots;
- an HDR source gets no automatic highlight shaping for its headroom;
- white balance arrives as the browser's RGB gains (`immichWhiteBalance`), not a spectral shift;
- an Ultra HDR JPEG's HDR rendition is scaled to its SDR base by the same pixels and median.

Then the decoders: the browser's raw decoder hands JavaScript the native development's floats
(it handed 16-bit codes scaled by the frame's peak, clipping negatives); LibRaw, libultrahdr and
our codecs are built for Linux with `-ffp-contract=off`, since WebAssembly makes no fused
multiply-adds and AHD demosaicing otherwise decides differently at scattered pixels; and both
sides meter an Ultra HDR rendition against the SDR base as libultrahdr decodes it, with one median.
Film off in the browser takes the bounded delivery knee (it compressed every value as x/(x+1)).
Auto Levels (a screen conversion's metering, the default for slide films) is read off the browser's
513-sample table on Linux too, rather than solved exactly at the metered highlight.

**One JPEG decoder.** Both sides decode JPEGs with libjpeg-turbo 3.0.4, built from source with its
C code paths only (`docker/Dockerfile`, stage `jpeg`, and its WebAssembly build in `wasm`): LibRaw,
libultrahdr and the codecs link it on Linux, and the browser decodes a JPEG original through the
same `ffc_decode` (Codecs.cpp: libjpeg-turbo, the colour profile, the Ultra HDR gain map, the
orientation) compiled into its raw decoder (`web/wasm/photo_stubs.cpp`, `photo-worker.js`), not
through its own `<img>` decoder, which differed by up to 11 levels at a 4:2:0 JPEG's colour edges.
The parity set's synthetic 1999 × 1333 4:2:0 JPEG keeps it so.

The parity test compares the two sides' 16-bit renders, each rounded to 8 bits: the browser's
8-bit preview adds a one-step triangular dither, which alone accounts for differences of one level
and, with a float's last bit, the odd two.

## Hooks: adding a Halide stage

The hooks are in `Immich/Hooks.h`; the per-pixel stages they call are in `Immich/Stages.h`. Every
backend (Linux JIT, wasm SIMD, WebGPU) builds from `Sources/FotufilmHalide`, so a stage added there
reaches all of them. `request/README.md` ("The pipeline's order") has where each control acts.

- **`pre_film`**: scene-linear Rec.2020, after Fotufilm's creative controls and before the film.
  Called at the end of `creative_exposure` (`Stages/Exposure.h`), which every film and film-off
  path calls. Per pixel: takes and returns `RGB` expressions.
- **`post_film`**: linear Display P3 after the print, before a black-and-white film's channels are
  averaged. Per-pixel form for the film-off print (`plain_print`, `Stages/Exposure.h`); Func form
  for the film print (`build_print`, `Graph/Frame.h`). It takes the pixel in the buffer being
  developed; slots 0 and 1 of our block say where that buffer sits in the frame (the hosts write
  them per tile), so a position-dependent stage such as grain matches across tiles.
- **`post_print`**: linear Display P3 after `post_film` and after a black-and-white film's channels
  are averaged (so toning a black-and-white film shows), before Fotufilm's grade: our finishing
  stages. The film path holds its result once (`Store::Display`) since each stage reads all three
  channels.

Our per-pixel stages read the `FOTUFILM_CONFIG_IMMICH` block (`config-layout.json`, appended after
Fotufilm's own; 846 slots: run `tools/generate-config-layout.py --update-lock` and
`tools/export-web-constants.py` after changing it, the second in the linux image with `c++` pointing
at clang). Slots 14 on are computed once by `request/immich-controls.mjs` (curve tables, the
calibration matrix) and copied by both hosts. Every stage is the identity, bit for bit, while its
switch slot is zero.

**The scene pass** (`Immich/Detail.h`) is where stages that read neighbouring pixels go. It runs on
the scene before Fotufilm's kernels see it, in each host: Linux in `HostEngine.render` (in place, in
tiles), the browser in a worker the render session calls (`web/scene-pass.js`). Its large blurs
are grids made once over the whole frame in plain C++ (`DetailPlan.h`); its fine stages run in
tiles grown by the plan's reach, so a tile, a region or the whole frame give the same bits. It is
not part of Fotufilm's kernels: changing it rebuilds only its own small module (`build.sh`, "Building
the scene pass"), never the 49 kernels. A stage that has to see the film's result cannot go there.

Adding a control:

1. The request field: `request/schema.json` and the table in `request/README.md`, in its own
   commit (the contract), with Lightroom's parameter and range (ADR 0003).
2. Its values: per pixel, the next free slots of the `IMMICH` block (`immich-controls.mjs SLOTS`
   and `Stages.h slots`, which a static assert ties to the block's size); in the scene pass, a
   `DetailField` and its place in `DETAIL_FIELDS`.
3. Its value on both hosts: `immich-controls.mjs` writes it (`edit.immich.slots` or
   `edit.immich.detail`); the browser's `applyControls` and Linux's `WebNativeEdit.options` copy
   the slots; the scene pass reads `detail` on both.
4. The stage in `Immich/Stages.h` (from a hook) or `Immich/Detail.h`; identity at its default. Add
   it to `test/stages/reference.mjs` and a case to `cases.mjs`, and a mutation to
   `scripts/test-stages.sh` that the case kills.
5. A case in `goldens/sets.mjs`, which is both the golden set and the parity set; approve the
   goldens deliberately (see "Golden renders"), rebuild the browser engine, and run the parity test.

A stage that changes the look of existing edits needs a process version (ADR 0002).

## Golden renders

The golden set (`goldens/sets.mjs`) is also the parity set: the Linux host renders its requests
at 1024 px for the 8-bit goldens (`goldens.mjs`), the browser build and immich-render render them
at full size for the parity test (`test-parity.mjs`, which adds one synthetic JPEG), and three of
them are 16-bit goldens through immich-render's own full-size path (`test-render.mjs`). The PNGs
live outside git, with their hashes in `goldens/pv1.json` and `goldens/pv1-render.json`.

The re-approval rule (ADR 0002, Consequences): a process version's goldens may be approved again only until
that version first deploys. Process version 1 is whatever first deploys, so until then its goldens
move with the engine, each approval saying in its commit which goldens moved and why; after it,
never. From then on a change that moves any golden is a new process version, and the old one's
behaviour stays in code.

## Pins

| What | Pin |
|---|---|
| Swift image | `swift:6.3.3-noble@sha256:e8632d88…ab10e` |
| LLVM, Clang, LLD | 22.1.8 release, `LLVM-22.1.8-Linux-ARM64.tar.xz`, sha256 `805efad2…acc34` |
| Halide (engine, Linux JIT, SIMD kernels) | `58868f0c7106f8e1214c8ae14f55e3157659b8e0` (Fotufilm's submodule pin), plus `docker/patches/halide-aarch64-linux-getauxval.patch` |
| Halide (WebGPU) | PR #8955 head `453209a8c1d8ec80e149f2e5441a398b42921bdd`, plus Fotufilm's WebGPU and Vulkan patches less `halide-vulkan-bool-uniforms` (see the Dockerfile) |
| Emscripten | emsdk 7.0.1, commit `a7c808831a666cc903fedb906c171a718cd97341` |
| LibRaw | 0.22.2, sha256 `de86b035…12cfa`, LGPL-2.1; shared library on Linux, static in the browser's decoder |
| libultrahdr | 2.0.2, sha256 `aa8d193b…1ef2c` |
| lcms2 (browser decoder) | 2.16, sha256 `d873d34a…45a51` |
| Fotufilm's web dependencies | `fotufilm/web/package-lock.json` |
| Ubuntu packages | not pinned: snapshot.ubuntu.com has no arm64 archive |

## Changes to Fotufilm

ADR 0001 meant the two hooks to be the only change to Fotufilm's own files. The input fixes (#29)
and browser–Linux parity (#31) needed more; every changed file below is marked in place
(Apache-2.0 §4(b)). Our own files inside Fotufilm's tree (`Immich/`, `CFotufilmCodecs/Immich*`)
are not listed. `git diff 20be1d420 -- engine/fotufilm` shows them all against the import.

| File | Why |
|---|---|
| `Package.swift` | Input fixes' sources; no fused multiply-adds in the codecs (parity). |
| `CFotufilmCodecs/Codecs.cpp`, `RawDecode.cpp`, `include/fotufilm_codecs.h` | Input fixes 1, 2, 4, 5, 6; the camera neutral and `ffc_camera_profile_apply` (camera profiles). |
| `CFotufilmHost/include/fotufilm.h`, `FotufilmHost/CInterface.swift` | The 16-bit Display P3 target; the as-shot white; `fotufilm_image_open_profiled` (camera profiles). |
| `FotufilmCore/DNGOpcodes.swift`, `FotufilmEditModel/WebLensRequest.swift` | Input fix 3. |
| `FotufilmCore/FilmEngine.swift` | Our slots; the browser's white-balance gains; the size ladder (parity). |
| `FotufilmCore/Pipeline.swift` | `Options.immich…`; the CPU Film-off develop. |
| `FotufilmCore/HalideBackend.swift` | The Linux host's smaller CPU tiles (immich-render's 2 GB). |
| `FotufilmCore/Stocks/aerochrome1443.json` | Its subtitle names its maker first, as every other profile does. |
| `FotufilmEditModel/WebNativeEdit.swift` | Our slots' values from the request. |
| `FotufilmHost/HostEngine.swift` | Parity: no sensor-following gauge, the film's own medium, no HDR highlight shaping; no start-up preparation of every film; the 16-bit target; the scene handed to the developer. |
| `FotufilmHost/HostService.swift` | Input fix 3; no sensor-following gauge (the editor path). |
| `FotufilmHost/HostCodecs+Portable.swift` | Input fix 7; the as-shot white; a camera profile in place of the camera profile correction. |
| `FotufilmHost/HostDeveloper.swift` | Film off on the CPU; the scene let go after its planar copy; strips. |
| `FotufilmHalide/Stages/Exposure.h`, `Graph/Frame.h` | The hooks; the film's strength in the print; the display held for the hook. |
| `FotufilmHalide/Pipeline/Cpu.h`, `Pipeline/Gpu.h` | `plain_print` takes the pixel; the print takes the scene (strength). |
| `FotufilmHalide/FotufilmHalide.cpp` | The tile's place in our slots; the scene to the print. |
| `FotufilmHalide/config-layout.json`, its lock and `include/FotufilmConfigLayout.h` | Our slot block, appended. |
| `tools/build-hdr-wasm.sh`, `web/engine/hdr_wasm.cpp`, `web/src/hdr-worker.js`, `hdr-color.js`, `photo-import.js` | Ultra HDR metered against libultrahdr's own SDR base (parity). |
| `web/engine/fotufilm_wasm.cpp`, `fotufilm_wasm_cpu.cpp` | The tile's place in our slots; the scene to the print. |
| `web/engine/raw_wasm.cpp`, `web/src/raw-worker.js`, `raw-import.js` | Fixes 1 and 7; floats rather than 16-bit codes (parity); the as-shot white; the JPEG photo decode; the camera matrix and neutral, and a raw with a camera profile applied (`withCameraProfile`; the worker `camera-profile-worker.js` is ours). |
| `FotufilmCore/DigitalReferenceReceiver.swift`, `ToneBase.swift` | Auto Levels read off the browser's table on Linux (parity). |
| `CFotufilmCodecs/RawDecode.cpp` (again), `FotufilmHost/HostCodecs+Portable.swift` (again) | The decode lets LibRaw's buffers go before its output is allocated; the frame moved, not copied, into the image (memory). |
| `web/src/photo-import.js`, `web/src/photo-worker.js` (ours) | JPEGs decoded by the native codecs in wasm (one JPEG decoder). |
| `web/src/render-session.js` (again), the profile builder build | Halation: runtime profiles at the size rung. |
| `web/src/engine.js`, `engine-constants.js` | Our slots; the Film-off delivery knee (parity); generated constants. |
| `web/src/render-session.js` | A duplicate declaration renamed (a syntax error at `98f36ef8`); runtime profiles solved at the size rung (parity). |
| `web/src/background-developer.js` | The log of which developer ran. |
| `FotufilmHalide/Stages/Random.h`, `Pipeline/Cpu.h`, `Pipeline/GpuBackend.h`, `Immich/Stages.h`; `FotufilmCore/FilmEngine.swift`, `web/src/engine.js` (again) | The grain's Poisson limit, exp(−λ), computed once by the host in double and passed in our slots 12 and 13: WGSL's `exp` is a few ULP off the CPU's, and a draw falling between the two counted one more on WebGPU (2 to 3 levels at isolated pixels). FilmEngine writes the slots for every Swift host, so Fotufilm's own hosts (the Mac app, Metal) change too, at isolated pixels; a host that writes zero there computes the limit in the kernel as before. `config-layout.json`, its lock, `include/FotufilmConfigLayout.h` and `engine-constants.js`: the block grew to 14 slots, so packs are exported again (the browser refuses a pack of another length). |

| `FotufilmHalide/Graph/Frame.h`, `Stages/Exposure.h` (again), `Immich/Hooks.h` | The remaining develop controls (#34): a third hook, `post_print`, after a black-and-white film's channels are averaged, on both prints; calibration at `pre_film`. |
| `FotufilmHalide/config-layout.json`, its lock, `include/FotufilmConfigLayout.h`, `web/src/engine-constants.js` (again) | Our block grew to 846 slots (curve tables, HSL, mix, toning, calibration, vignette), so packs are exported again. |
| `FotufilmHalide/include/module.modulemap`, `FotufilmHost/HostEngine.swift` (again) | The scene pass (`Immich/Detail*`, `include/FotufilmImmichDetail.h`): the Linux host runs it on the scene in `render`. |
| `FotufilmEditModel/WebNativeEdit.swift` (again), `web/src/engine.js` (again) | Our slots from 14 on (`edit.immich.slots`) and the scene pass's values (`edit.immich.detail`). |
| `web/src/render-session.js` (again) | The scene pass on the frame, the meter and a viewport's region (`scenePass`); our slots into the controls; the geometry stage making the frame from the photograph (`geometry`, #36). |
| `FotufilmHost/HostEngine.swift` (again), `FotufilmEditModel/WebNativeEdit.swift` (again) | The geometry stage: the photograph at the plan's scale made into the frame, which then renders (`edit.immich.geometry`). |

Fotufilm's CLI is not changed: `tools/packs` does its pack export on Linux.

## Building, sizes and where to build

Measured on this Mac (M-series, 12 cores, OrbStack with 8 GB for Docker):

| Image or step | Size | Time |
|---|---|---|
| `immich-engine-llvm` (the Swift base, LLVM 22.1.8, a 1.7 GB download) | 20.5 GB | about 10 min, mostly the download |
| `immich-engine-linux` (Halide built twice, LibRaw, libultrahdr) | 5.8 GB | about 5 min over `llvm` |
| `immich-engine-wasm` (Emscripten, wasm LibRaw and lcms2, the Swift wasm SDK) | 8.6 GB | about 10 min over `linux` |
| `immich-render`, the runtime image | 6.1 GB | about 5 min over `linux` |
| `build-linux.sh` | 51 MB library | 1.5 min (10 s for a Swift-only change) |
| `build-wasm.sh` | 1.5 GB bundle | about 1.4 h cold (packs 17 min, kernels 30 min, link and `wasm-opt` 22 min); a few minutes when kernels, link and packs are kept. `wasm-opt` was killed at 8 GB once our stages joined every kernel (#34): `build-wasm.sh` asks for 10 GB (`IMMICH_ENGINE_MEMORY`); the other jobs keep `docker.sh`'s 8 GB |

Docker's build cache holds 25–37 GB after a browser build. uluru (an 8 GB M2, with OrbStack
given 4 GB) can neither build the browser engine nor comfortably build the toolchain images, so
build elsewhere and move the image:

```sh
engine/scripts/render.sh save ~/immich-render-image        # builds, then immich-render.tar.gz (1.45 GB, 31 s)
# copy it to uluru, then there:
gunzip -c immich-render.tar.gz | docker load
```

uluru needs only `immich-render` (the runtime image, arm64). Immich's own image needs the browser
bundle in `web/static/engine` at its build; Immich's web build copies it whole (1.5 GB). No image
goes to any registry.

## Known gaps

- Three places where both hosts render as the browser does rather than as Fotufilm does natively:
  HDR highlight shaping, spectral white balance and the film gauge following the sensor. Measured,
  with what each would take and a recommendation, in
  [`docs/research/browser-native-differences.md`](../docs/research/browser-native-differences.md).
  Not decided.
- The film grain model (`film.grainModel` `film`) on a colour film renders a little differently on
  the two hosts: Gold 200 on `canon.cr2` is up to 7 levels apart in 0.11% of samples, mean 0.05,
  at any `colourGrain`. The browser's WebGPU and SIMD agree with each other; a black-and-white
  film matches. Accepted for now, as grain is random texture: parity holds that case to its own
  tolerance (`FILM_GRAIN_ON_COLOUR` in `scripts/test-parity.mjs`: max 8 levels, mean 0.1). Where it
  lives, not yet confirmed: the kernel's mix of the three records (`fotufilm/Sources/FotufilmHalide/Graph/Frame.h`,
  the grain's `own` and `shared` terms) is one graph for every host, so the likelier source is the
  tiles it samples, which each host renders itself (`fotufilm/Sources/FotufilmCore/FilmGrainTiles.swift`,
  `tiles()`): natively on Linux, in the browser's WebAssembly. A black-and-white film reads only
  the green record's tiles; a colour film reads all three. Fixing it is a Fotufilm change, and a
  Fotufilm pull request.
- Lens correction: #36 adds lens profiles to the same profiles folder (the selection script and
  `render/camera-profiles.mjs` read only camera profiles today).
- Camera profiles leave out the profile's tone curve and Adobe Color's point curve, on purpose
  (`docs/research/camera-profiles.md`); and whether Camera Raw draws Adobe Color's look table after
  Adobe Standard's or in its place is not known from any source (this engine draws it after).
