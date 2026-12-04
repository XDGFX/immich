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
| `fotufilm/Sources/FotufilmHalide/Immich/Stages.h` | Our stages behind them: Contrast, Whites and Blacks before the film, grain after the print (ours). |
| `request/` | The engine request: the contract (`README.md`), its schema, examples, the parity set, and `engine-request.mjs`, which both hosts render a request through (ours). |
| `render/` | `immich-render`: the Node server, its Node-API addon and its PNG writer (ours). |
| `fotufilm/Sources/CFotufilmCodecs/Immich*.{hpp,cpp}` | Input fixes 1, 2, 4, 5 and 6 (ours). |
| `docker/Dockerfile` | Toolchain images `codecs`, `linux`, `wasm`, and the `render` image (`immich-render`). Every pin is here. |
| `scripts/` | Build and test commands (below). `scripts/wasm/` runs inside the `wasm` image. |
| `tools/packs/` | `engine-packs`: Fotufilm's pack and stage export, for Linux (ours, over Fotufilm's package). |
| `web/` | The browser entry the web app loads (`immich-engine.js`) and its bundler. |
| `test/` | Input-fix tests (`input-fixes/`), host tests and the render driver (`host/`). |
| `fixtures/manifest.json` | Cal's originals the tests use: share path, size, SHA-256. The files are never committed. |
| `goldens/` | The golden set per process version (`sets.mjs`) and its manifest (`pv1.json`). The PNGs are never committed. |

## Commands

All from the repo root. Docker (OrbStack) and Node are the only host tools.

```sh
# Originals (and goldens) into ~/.cache/immich-engine-fixtures (or $IMMICH_ENGINE_FIXTURES).
# The share is only read. On this Mac the share is /Volumes/tjuta; on uluru it is mounted elsewhere.
node engine/scripts/fixtures.mjs fetch --photos /Volumes/tjuta --goldens <golden store>
node engine/scripts/fixtures.mjs store-goldens <golden store>   # keep approved goldens

engine/scripts/test-input-fixes.sh      # fixes 1, 2, 4, 5, 6 at the codecs' C boundary (codecs image)
engine/scripts/build-linux.sh           # libFotufilmHost.so + render + host_test → engine/build/linux
engine/scripts/test-host.sh             # fixes 3 and 7 through fotufilm.h
node engine/scripts/goldens.mjs check   # golden renders, process version 1
node engine/scripts/goldens.mjs approve 1   # (re)write goldens: only before process version 1 first deploys
node engine/scripts/test-render.mjs     # immich-render: tone curves at stated points, 16-bit goldens
node engine/scripts/test-render.mjs approve   # (re)write the 16-bit goldens, under the same rule

engine/scripts/build-wasm.sh            # browser engine → engine/fotufilm/web/public, bundle → web/static/engine
engine/scripts/test-web-page.sh         # web build, then /utilities/engine renders an original (Playwright)
node engine/scripts/test-webgpu-gate.mjs    # Fotufilm's WebGPU-versus-CPU gate, Playwright's Chromium

node --test engine/request/ engine/render/  # the request translator and immich-render's PNG writer
engine/scripts/render.sh build              # immich-render's image (engine/render/README.md)
node engine/scripts/test-parity.mjs [--cpu] # browser build against the real immich-render, full size
```

Run the parity test whenever kernels, decoders, the request translator or the Lensfun pin change.
It fails if any sample of any case is more than one 8-bit level apart, and it checks that Immich's
thumbnail code keeps the colour of a real render.

The browser runs in Playwright's own Chromium. The flags that give it a WebGPU adapter (Apple
Metal on this Mac, headless) are `--enable-unsafe-webgpu --ignore-gpu-blocklist --enable-gpu`;
the WebGPU gate, the parity test and the check page's spec launch it with them.

A cold `build-wasm.sh` takes about 1.5 hours here, nearly all of it Halide generating the 81
SIMD kernels and `wasm-opt` on the SIMD module (give Docker 8 GB). The bundle is about 1.5 GB,
almost all of it film packs and their output-media deltas.

The first image build compiles two Halides and downloads LLVM (1.7 GB). `IMMICH_ENGINE_LLVM_URL`
may point `docker.sh` at a local copy of the same release; its checksum is still checked.

## How the web app loads the engine

`engine/scripts/build-wasm.sh` bundles `engine/web/immich-engine.js` with Fotufilm's browser engine
and its runtime assets into `web/static/engine/` (git-ignored, and ignored by the web app's
Prettier and ESLint), served at `/engine/`. The web app imports it at runtime through
`web/src/lib/engine/engine.ts` (`loadEngine()`); without a build that rejects with
`EngineUnavailableError`. `/utilities/engine` is a check page (no menu entry) that renders an
original with a film.

The API is `ENGINE_API_VERSION` 2, listed in `request/README.md`: `render(session, image,
request, { maxEdge })` takes the engine request. Developing runs in a worker; `backend` is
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

The parity test compares the two sides' 16-bit renders, each rounded to 8 bits: the browser's
8-bit preview adds a one-step triangular dither, which alone accounts for differences of one level
and, with a float's last bit, the odd two.

## Hooks: adding a Halide stage

Both hooks are in `Immich/Hooks.h`; the stages they call are in `Immich/Stages.h`. Every backend
(Linux JIT, wasm SIMD, WebGPU) builds from `Sources/FotufilmHalide`, so a stage added there reaches
all of them.

- **`pre_film`**: scene-linear Rec.2020, after Fotufilm's creative controls and before the film.
  Called at the end of `creative_exposure` (`Stages/Exposure.h`), which every film and film-off
  path calls. Per pixel: takes and returns `RGB` expressions.
- **`post_film`**: linear Display P3 after the print, before Fotufilm's colour grade. Per-pixel form
  for the film-off print (`plain_print`, `Stages/Exposure.h`); Func form for the film print
  (`build_print`, `Graph/Frame.h`), which is the per-pixel form applied to the display Func.
  It takes the pixel in the buffer being developed; slots 0 and 1 of our block say where that
  buffer sits in the frame (the hosts write them per tile), so a position-dependent stage such as
  grain matches across tiles.

Our stages read the `FOTUFILM_CONFIG_IMMICH` block (`config-layout.json`, appended after
Fotufilm's own; run `tools/generate-config-layout.py` and `tools/export-web-constants.py` in the
`wasm` image after changing it). Every stage is the identity, bit for bit, at zero.

Adding a control:

1. The request field: `request/schema.json` and the table in `request/README.md`, in its own
   commit (the contract), with Lightroom's parameter and range (ADR 0003).
2. Its slot: the next free slot of the `IMMICH` block, or a larger block.
3. Its value on both hosts: `engine-request.mjs` writes it into the edit's params as an
   `immich…` key; `web/src/engine.js` `applyControls` (browser) and `WebNativeEdit.options`
   (Linux) put it in the slot.
4. The stage in `Immich/Stages.h`, called from a hook; identity at its default.
5. A golden case in `goldens/sets.mjs` and a parity case in `request/parity.mjs`; approve the
   goldens deliberately (see "Golden renders"), rebuild the browser engine, and run the parity test.

A stage that reads neighbouring pixels (clarity, sharpening, noise reduction) needs a Func-level
hook in `Graph/Frame.h` instead of these per-pixel ones. A stage that changes the look of existing
edits needs a process version (ADR 0002).

## Golden renders

The golden set (`goldens/sets.mjs`) is also the parity set: the Linux host renders its requests
at 1024 px for the 8-bit goldens (`goldens.mjs`), the browser build and immich-render render them
at full size for the parity test (`test-parity.mjs`, which adds one synthetic JPEG), and three of
them are 16-bit goldens through immich-render's own full-size path (`test-render.mjs`). The PNGs
live outside git, with their hashes in `goldens/pv1.json` and `goldens/pv1-render.json`.

The re-approval rule (ADR 0002): a process version's goldens may be approved again only until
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

Every change is marked in the file. Beyond the two hooks (`Stages/Exposure.h`, `Graph/Frame.h`),
the input fixes change: `CFotufilmCodecs/RawDecode.cpp`, `Codecs.cpp`,
`include/fotufilm_codecs.h`, `FotufilmCore/DNGOpcodes.swift`, `FotufilmEditModel/WebLensRequest.swift`,
`FotufilmHost/HostService.swift`, `FotufilmHost/HostCodecs+Portable.swift`, `Package.swift`,
`web/engine/raw_wasm.cpp` and `web/src/raw-worker.js`; the path log changes
`web/src/background-developer.js`; and `web/src/render-session.js` declares `measured` twice in one
scope at `98f36ef8` (a syntax error that stops any bundler), renamed. Fotufilm's CLI is not
changed: `tools/packs` does its pack export on Linux.

For our stages and parity (#31): `Stages/Exposure.h` (`plain_print` takes the pixel),
`Pipeline/Cpu.h`, `Pipeline/Gpu.h`, `Graph/Frame.h` (the post-film hook's call and its stored
display), `config-layout.json` and its generated lock, header and `web/src/engine-constants.js`,
`FotufilmHalide.cpp`, `web/engine/fotufilm_wasm.cpp` and `fotufilm_wasm_cpu.cpp` (the tile's place
in our slots), `FotufilmCore/FilmEngine.swift` and `Pipeline.swift` (our slots, the browser's white
balance, the size ladder, the CPU Film-off develop), `FotufilmEditModel/WebNativeEdit.swift`,
`FotufilmHost/HostEngine.swift`, `HostService.swift`, `HostDeveloper.swift` and `CInterface.swift`
(the browser's medium, gauge and HDR choices, Film off on the CPU, the 16-bit target),
`CFotufilmHost/include/fotufilm.h`, `CFotufilmCodecs/ImmichUltraHDR.cpp` (ours, its median), and
`web/src/engine.js`, `photo-import.js` and `hdr-color.js` (our slots, the Film-off knee, the Ultra
HDR metering), and `web/engine/hdr_wasm.cpp`, `tools/build-hdr-wasm.sh` and `web/src/hdr-worker.js`
(the SDR base the HDR rendition is metered against), `Package.swift` (no fused multiply-adds in
the codecs). For the as-shot white and the decoder's floats: `web/engine/raw_wasm.cpp`, `web/src/raw-worker.js`,
`raw-import.js`, `FotufilmHost/HostCodecs+Portable.swift` and `CInterface.swift`. For immich-render's
memory: `FotufilmCore/HalideBackend.swift` (the Linux host's tile budget) and the hand-over of the
decoded scene in `HostEngine.swift` and `HostDeveloper.swift`. `FotufilmCore/Stocks/aerochrome1443.json`'s
subtitle names its maker, Kodak, first, as every other profile does.

## Known gaps

- `film.strength` and `film.halation` are accepted but not rendered (`request/README.md`).
- The browser's profile builder (`profile/builder.wasm`, Swift wasm SDK) is not built: lens
  correction and film settings in the browser need it. The film settings catalogue is built.
