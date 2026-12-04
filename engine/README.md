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
| `fotufilm/Sources/CFotufilmCodecs/Immich*.{hpp,cpp}` | Input fixes 1, 2, 4, 5 and 6 (ours). |
| `docker/Dockerfile` | Toolchain images: `codecs`, `linux`, `wasm`. Every pin is here. |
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
node engine/scripts/goldens.mjs approve 1   # (re)write goldens: see ADR 0002 before doing this

engine/scripts/build-wasm.sh            # browser engine → engine/fotufilm/web/public, bundle → web/static/engine
engine/scripts/test-web-page.sh         # web build, then /utilities/engine renders an original (Playwright)
node engine/scripts/test-webgpu-gate.mjs    # Fotufilm's WebGPU-versus-CPU gate, Playwright's Chromium
node engine/scripts/compare-browser-linux.mjs   # browser renders of the golden requests vs the goldens (report only)
```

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

The API (`ENGINE_API_VERSION` 1): `stocks()`, `filmEdit(stock)`, `openOriginal(file)`,
`createSession()`, `render(session, image, edit, { maxEdge })` → `{ canvas, pixels, width,
height, backend }`. Developing runs in a worker; `backend` is `webgpu`, or `simd` for the CPU.
The engine also logs `[engine] developing on WebGPU` (or `on the CPU (wasm simd)`) to the console
whenever the path changes. No threads: no cross-origin isolation is needed.

`filmEdit(stock)` is Fotufilm's editor's default edit with that film; its JSON, as `{"edit": …}`,
is also the request the Linux library's `fotufilm_render` takes, so both sides render the same
request.

## Hooks: adding a Halide stage

Both hooks are in `Immich/Hooks.h` and are identity today. Every backend (Linux JIT, wasm SIMD,
WebGPU) builds from `Sources/FotufilmHalide`, so a stage added there reaches all of them.

- **`pre_film`**: scene-linear Rec.2020, after Fotufilm's creative controls and before the film.
  Called at the end of `creative_exposure` (`Stages/Exposure.h`), which every film and film-off
  path calls. Per pixel: takes and returns `RGB` expressions.
- **`post_film`**: linear Display P3 after the print, before Fotufilm's colour grade. Per-pixel form
  for the film-off print (`plain_print`, `Stages/Exposure.h`); Func form for the film print
  (`build_print`, `Graph/Frame.h`), which is the per-pixel form applied to the display Func.
  While `kPostFilmIsIdentity` is true the film path's graph is exactly Fotufilm's. The first
  post-film stage clears it and stores `display` (`b.store`) in `build_print`.

A stage's parameters need configuration slots: extend `FotufilmConfigLayout.h` /
`config-layout.json` the way Fotufilm adds a control, and fill them from the edit. A stage that
reads neighbouring pixels (clarity, sharpening, noise reduction) needs a Func-level hook in
`Graph/Frame.h` instead of these per-pixel ones. A stage that changes the look of existing edits
needs a process version (ADR 0002).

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

## Known gaps

- Fotufilm's Linux host renders no film-off edit without a GPU ("Developing with no film needs a
  GPU developer"), so there is no film-off golden.
- The browser and Linux renders of the same request are far apart today
  (`compare-browser-linux.mjs`); parity is a later ticket's test.
- The browser's profile builder (`profile/builder.wasm`, Swift wasm SDK) is not built: lens
  correction and film settings in the browser need it. The film settings catalogue is built.
