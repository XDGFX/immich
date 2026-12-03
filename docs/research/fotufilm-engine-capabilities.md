# What the Fotufilm engine can do, in a browser and on a Linux server

Research for issue #3. It covers the engine's controls other than the film model, the order of its
render pipeline, the browser build, a headless arm64 Linux render, whether the two produce the same
pixels, and what a copy into this AGPL fork must carry. It doesn't repeat the raw and JPEG input
review (`raw-and-jpeg-input-processing.md`); the fixes listed there still apply.

Source: `github.com/DhaliwalX/fotufilm-engine` at `upstream/main` `98f36ef` (2 December 2026).
Paths below are relative to that repository. The catalogue
`Sources/FotufilmEditModel/EditorControlCatalogue.swift` is cited as `Cat:line`.

## Answer

- **Controls.** About 110 controls, almost all of them modelling film, optics or printing. The
  ordinary editing set is small. It has exposure, highlights and shadows; white balance (warmth
  and tint) plus a scene-light preset; saturation and vibrance; a 3×3 shadows/midtones/highlights
  grade; black and white point; crop, straighten, perspective, 90° rotation and flip; and lens
  correction (a profile plus manual distortion, vignetting and two lateral-CA sliders). Local
  editing is **one** colour, light or subject mask. There is **no tone curve, no contrast,
  whites or blacks slider, no HSL mixer, no sharpening, no noise reduction, no texture, clarity
  or dehaze, and no brushes or gradients**.
- **Pipeline.** Lens correction and geometry run first, on the decoded scene. Then come scene
  edits in linear Rec.2020 (white balance, highlights and shadows, saturation), the spectral film
  exposure, optics and halation, development and grain, and the print to display-linear Display
  P3. The grade and output encoding come last. There's no stage-hook API. Other controls fit
  cleanly in two places without editing the engine: on the scene-linear Rec.2020 buffer **before**
  the film, or on the display-linear P3 output **after** it.
- **Browser.** Halide C++ compiled to wasm with Emscripten, with WGSL kernels that Halide
  generates for WebGPU. It falls back to a SIMD wasm CPU path when WebGPU isn't there. The build
  output is about 19 MB, plus per-film data packs. LibRaw 0.22.2 is compiled to wasm, so raw
  files decode in the browser. Measured on an M4 Pro in Chrome, a warm 1080p preview takes about
  11 ms and the first frame 0.27 s. The repo records no full-resolution figure. A host calls
  framework-free ES modules that run in workers.
- **Linux server.** The `fotufilm` CLI doesn't run on Linux; it stops with "Image I/O requires
  macOS". The headless path is `libFotufilmHost`, a C interface (`fotufilm.h`) that takes a
  file path and the editor's render request as JSON. On a machine with no GPU it renders on the
  Halide CPU pipeline. I built it and ran it in an arm64 Linux container capped at 4 GB and 8 CPUs,
  on an M4 Pro. A full 16 MP raw rendered in 2.0 s warm and 3.9 s on 4 CPUs, peaking at 1.5 GB.
  The catch is Halide's just-in-time compiler: each new film variant costs 16–40 s the first
  time in a process, and nothing caches that on Linux. The server needs a long-lived render
  process. On uluru's M2, expect roughly 3–6 s per full-size render once warm (an estimate,
  not measured there).
- **Same pixels?** Not bit for bit, but within a tested tolerance. The browser's WebGPU path is
  gated against its own wasm CPU path at ≤ 1 level in 8 bits. Both share the Halide graph that
  the native CPU path runs, and they draw grain the same way. Nothing tests the browser against a
  native Linux render, though. The decoders also differ: the browser's own JPEG decoder against
  libjpeg, and LibRaw 0.22.2 in wasm against whatever LibRaw the server links.
- **Licences.** The code is Apache-2.0 and the 47 film profiles and editor glyphs are
  CC BY-SA 4.0. Nothing blocks the copy. Keep `LICENSE`, `NOTICE`, `LICENSING.md`,
  `THIRD_PARTY_NOTICES.md` and `licenses/`, mark the files you change, and attribute the
  profiles. Take LibRaw under LGPL-2.1, not CDDL. Drop the Fotufilm name and logos.

## Controls other than the film

All controls are declared once in the catalogue (`Cat:59` lists the groups: film, light, print,
frame, pipeline). The CLI, web, Flutter and plug-in surfaces are generated from it by
`swift run fotufilm-controls` (`AGENTS.md`).

| Group | Controls | Range, default | Source |
| --- | --- | --- | --- |
| Exposure | `exposure` | −2…+2 stops (accepts ±5), 0 | Cat:1334 |
| | `autoAdjustment` | solves exposure, highlights and shadows | Cat:1349 |
| | `highlights`, `shadows` | −1…1, 0; scene-referred, split at 18 % grey | Cat:1360, 1376 |
| | `localTone` ("Regional") | toggle, on | Cat:1390 |
| | `hdrRange`, `hdrRollOff` | 0…1 (1), 0…2× (1) | Cat:1539, 1554 |
| White balance | `warmth` | stored as mired, shown as 2000–12000 K | Cat:1424 |
| | `tint` | −100…100 Duv, 0 | Cat:1445 |
| | `sceneLight`, `sceneLightKelvin` | presets, or 1000–25000 K | Cat:1462, 1478 |
| Colour | `saturation` | 0…2×, 1 | Cat:1497 |
| | `vibrance` | −1…1, 0 | Cat:1513 |
| Grade (after the print) | shadows, midtones and highlights × warmth, tint and level | nine sliders, −1…1 | Cat:2236–2261 |
| | `gradeSpace` | grade on encoded sRGB values, not linear | Cat:1529 |
| | `blackPoint`, `whitePoint` | 0…0.5, 0.5…1 of the encoded signal | Cat:2271, 2285 |
| Geometry | `crop` (four corners), `straighten`, `perspectiveVertical`, `perspectiveHorizontal`, `rotation`, `flip` | straighten and perspective −15…15° | Cat:2302–2354 |
| Lens | `lensCorrection`, `lensProfile`, `lensAmount` | amount 0…1, 1 | Cat:1260–1295 |
| | `lensDistortion`, `lensVignetting`, `lensRedCyan`, `lensBlueYellow` | −1…1, 0 | Cat:1297–1331 |
| Local | `selective`: one colour, light or subject mask | range 0.05–0.6, softness 0.05–1 | Cat:2356, 98–107 |
| Optics | three filters, metering, diffusion, focal length, veiling glare, coating | | Cat:1030–1257 |
| Grain | amount, mottle, size, colour, per-layer, scan softness, model, seed | | Cat:353–593 |
| Halation | model, amount, return, colour, base haze, anti-halation and more | | Cat:596–790 |
| Development | couplers, edge contrast, push ±2 stops, bleach bypass, expired, long exposure | | Cat:795–1027 |
| Print | medium, illuminant, surface, printer lights, highlight and shadow detail, enlarger, borders | | Cat:1572–2209 |

Missing, compared with Lightroom:

- **Tone curve.** The editor's tone chart is display-only (`docs/documentation.html:71`).
- **Contrast, whites and blacks.** The nearest are push, the printer lights, highlight and
  shadow detail, and black and white point.
- **HSL or colour mixer, colour-grading wheels.** Only the 3×3 grade exists.
- **Texture, clarity, dehaze.** Not in the source.
- **Sharpening.** Only an internal per-medium print sharpen (`config-layout.json:321`).
- **Noise reduction.** None. Raw decodes without it (`Sources/CFotufilmCodecs/RawDecode.cpp:2`).
- **Brushes, linear and radial gradients, several masks.** Local editing is the one selective
  mask (`SelectiveState.swift`), and graduated filters are out of scope
  (`LensFilter.swift:5`). Selective renders the whole photo twice, once with the base edit and
  once with the selection's, and blends the two through the mask
  (`shared/FotufilmApp/FilmRender.swift:1545-1570`). That costs a full second render per mask,
  so it won't scale to many brushes.
- **Healing, post-crop vignette, defringe, auto upright.**

Lens profiles: the bundled catalogue is empty on purpose, because only measured coefficients
are accepted. `tools/import-lensfun.swift` converts the Lensfun database, which is
CC BY-SA 3.0, and the user imports it (`shared/FotufilmApp/LensCatalogueStore.swift:11-13`;
in the browser it is kept in IndexedDB, `web/src/lens-catalogue.js`). The fork would have to
ship or import Lensfun data, with its attribution.

## Pipeline order

1. **Decode** to scene-linear Rec.2020, the engine's one scene space
   (`Sources/FotufilmHalide/Stages/Exposure.h:17-18`). Raw goes through Core Image on Apple and
   LibRaw elsewhere. Log and transfer encodings are undone by `host_transfer_decode`
   (`Stages/Transfer.h:94`).
2. **Lens correction, then geometry** (rotate, flip, straighten, perspective, crop), in the host
   before the engine (`shared/FotufilmApp/FilmRender.swift:521-529, 1964-1979`;
   `Sources/FotufilmHost/SceneGeometry.swift:13`). The fraction of the frame the crop keeps is
   passed on as `frameCoverage`, so grain and halation scale with the crop.
3. **Scene edits**, linear Rec.2020 (`Exposure.h:130-145`): HDR range compression, white
   balance gains, highlights and shadows (against a regional tone grid, `:83`), then saturation
   and vibrance.
4. **Spectral exposure** into per-layer film exposure, AP0 primaries and D65, where 1 is
   metered mid-grey (`Exposure.h:15, 72`).
5. **Optics**, in linear layer exposure: diffusion, camera gate, veiling glare, film MTF,
   halation (`Graph/Frame.h:306-483`).
6. **Development**: log exposure, couplers, adjacency, the characteristic curve, density and
   grain (`Frame.h:487-938`). The result is dye density, which is data, not colour
   (`Sources/FotufilmCore/PipelineStage.swift:9-14`).
7. **Print**: enlarger and print MTF, paper with shadow and highlight detail
   (`Frame.h:953-1080`). The paper dyes integrate straight to display-linear Display P3
   (`Exposure.h:60-62`).
8. **Finish and grade**: the scanned-negative finish, then the 3×3 grade in display-linear P3,
   or in encoded sRGB with `gradeSpace` (`Stages/Print.h:99-102`; `Transfer.h:195-200`;
   `Frame.h:1099-1111`).
9. **Output encoding** (optional): P3 to the host's primaries, an SDR shoulder, the host's
   transfer (`Transfer.h:124-138`). Without it the engine hands back linear P3.

### Where other controls can go

There is no plug-in point inside the pipeline. It is compiled into fused Halide graphs with
ahead-of-time variants, so a new stage inside it means editing `Frame.h` or `Exposure.h` and
regenerating the kernels (`Sources/FotufilmHalide/README.md`). Three seams need no engine
changes:

- **Before the film (scene-referred).** `processChecked(linearRGB:)`
  (`Sources/FotufilmCore/Pipeline.swift:446`) takes a linear Rec.2020 buffer. Lens correction
  and geometry already work this way. Develop-style controls belong here: a tone curve on scene
  values, HSL, noise reduction, and brushes and gradients as exposure, white balance or
  saturation masks.
- **Between negative and print.** `developNegativeChecked` and `printPositiveChecked`
  (`Pipeline.swift:640, 659`). The intermediate is density, and the catalogue says not to grade
  it (Cat:2436-2439).
- **After the film (display-referred).** Ask for linear output (display-linear P3,
  `PipelineStage.swift:43`; `FOTUFILM_PIXELS_RGBA32F_LINEAR_P3` in `fotufilm.h`), apply your
  own grade, curve or sharpening, then encode. Leave the built-in grade neutral if you own
  this end.

`FilmRender.installDevelopmentBackend` replaces the whole renderer, not single stages
(`docs/rendering-integration.md`).

So brushes and gradients for this fork are host code on the scene buffer before the film. A
masked adjustment there changes the light that reaches the film, so grain and halation still
respond to it. That is the physically right place for it.

## Browser build

**How it is built.** `tools/build-wasm.sh` (`docs/support.html:88-112`):

1. Exports one `.pack` per film with `fotufilm --dump-wasm-pack` (lines 73-131).
2. Compiles CPU kernels per feature mask and links `web/engine/fotufilm_wasm_cpu.cpp` with
   `em++ -O3 -msimd128` into `web/public/fotufilm.{mjs,wasm}` (lines 208-215).
3. Calls `tools/build-webgpu-wasm.sh`. A patched Halide generator writes the WGSL kernels and
   `em++ --use-port=emdawnwebgpu -sJSPI` links `fotufilm-webgpu.{mjs,wasm}` (lines 20-38). This
   needs Halide built with `tools/build-halide.sh --webgpu`: the upstream WebGPU work plus nine
   `tools/halide-webgpu-*.patch` files. Without it the script skips the GPU module, and the
   browser renders on the CPU only (`build-wasm.sh:219-226`).

The other decoders are separate Emscripten builds: LibRaw, libtiff, libpng and libultrahdr. Only
the profile worker is Swift compiled to wasm (`tools/build-web-profile.sh`, Swift 6.3.3 wasm
SDK). The editor UI is Flutter `build web --wasm` (`flutter/tool/build-web.sh:23`). CI
(`.github/workflows/ci.yml`) runs on macOS and **never runs `build-wasm.sh`**, Playwright or
the WebGPU quality test.

**Size.** The built output is "nineteen megabytes" (`.gitignore:13`). One film pipeline's WGSL
alone is 7.5 MB with 132 entry points (`tools/webgpu-performance.md:58`). Films come as separate
packs under `packs/`. There is no size budget. A browser without WebAssembly gets pre-rendered
JPEGs.

**Raw.** LibRaw 0.22.2 in wasm, single-threaded in a worker (`tools/build-raw-wasm.sh:12,33-48`),
decoding to 16-bit linear Rec.2020 (`web/engine/raw_wasm.cpp:69-87`). It takes DNG, CR2, CR3,
NEF, ARW, RAF, ORF, RW2 and the rest (`web/src/media-types.js:1-31`), up to 120 MP with a 768 MB
LibRaw limit in a 2 GB heap (`raw_wasm.cpp:18,67,92-94`). JPEG, WebP and AVIF use the browser's
decoder. TIFF uses libtiff with lcms2, and HEIC uses `@hevcjs` (`web/src/photo-import.js:1-64`).

**How a host calls it.** Framework-free ES modules, with decode, develop and encode in workers
(`web/src/developer-connection.js:51`). There are three levels:

- `createDeveloper(pack, onProgress, {preferGpu})` and `developer.develop(source, controls, …,
  {bitDepth, colorSpace, region})`, which return RGBA8 or RGBA16 pixels
  (`web/src/engine.js:882-887, 1409`).
- `createBrowserBackend()` (`web/src/backend/browser.js:16`) with
  `RenderSession.render({image, edit, stock, maxEdge, bitDepth, colorSpace, viewport})`. It
  returns a canvas, blob, size and timing (`web/src/render-session.js:510-532, 977-1003`).
  `exportImage` writes JPEG, PNG, TIFF or DPX (`backend/browser-export.js:10-35`).
- `globalThis.fotufilmEngine.call(method, paramsJSON, bytes)`, the bridge the Flutter editor
  uses (`web/src/flutter-bridge.js:432-449`). It is the same method set as the native
  `fotufilm_host_call`.

The session level is the one to embed in Immich's Svelte web app. The workers are created with
`new URL(…, import.meta.url)`, which Vite handles. The wasm, packs and decoder directories have
to be served alongside.

**Speed** (`tools/webgpu-performance.md:66-126`, Chrome on an Apple M4 Pro). Warm Gold 200
frames take 3.7 ms at 960×540 and 11.1 ms at 1920×1080 (13.0 ms when the source is new). The
first frame takes 0.27 s, and the editor is ready in 1.4 s on a first visit and 0.95 s after.
No full-resolution export time is recorded; `web/test/large.html` times a 100 MP frame but its
result isn't written down. Without WebGPU, or when shaders stall, it falls back to the wasm CPU
path (`engine.js:1415-1444`), and layered-transport films always use the CPU. I didn't build
the web bundle: it needs Emscripten and a patched Halide, which is more than this ticket.

## Headless Linux render

**There's no CLI on Linux.** The `fotufilm` executable builds there, but every image path sits
behind `#if canImport(ImageIO)`, and on Linux it ends with `fail("Image I/O requires macOS
(ImageIO). The FotufilmCore library itself is portable.")` (`Sources/fotufilm/main.swift:769,
1668`).

**The library path is `FotufilmHost`.** It's a dynamic library with the C interface
`Sources/CFotufilmHost/include/fotufilm.h`. That interface is the one the Linux desktop app and
Android use:

- `fotufilm_engine_create`
- `fotufilm_image_open(engine, path)`, which decodes raw through LibRaw and HEIC, JPEG, PNG,
  TIFF and EXR through the system libraries
- `fotufilm_render(engine, image, request_json, target)`, where `request_json` is the web
  editor's render request and the output is RGBA8 Display P3 or RGBA32F linear P3
- `fotufilm_host_call`, the editor's full method set, export included

Renders are thread-safe and run one at a time per engine. On Linux the engine picks CUDA or
Vulkan when a device answers (`HostPlatform+Linux.swift`). Otherwise it uses the portable Halide
CPU developer (`HostEngine.swift:228-236`). A Docker VM on a Mac has no GPU, so the CPU
developer is what runs here.

There are two ways to build it:

- **SwiftPM with Halide as a JIT** (what I tried). `swift build -c release --product
  FotufilmHost` needs `HALIDE_ROOT` (with `include/Halide.h` and `lib/libHalide.so`,
  `Package.swift:7-18`) and the `-dev` packages for LibRaw, lcms2, libjpeg, libpng, libtiff,
  libheif and OpenEXR. It also needs the FFmpeg headers: without them, `CFotufilmVideo`
  compiles empty and the library fails to load with `undefined symbol: ffv_available`, even for
  stills. `libHalide.so`, 158 MB with LLVM inside it, then ships with the server.
- **The release script** `tools/build-desktop-engine-linux.sh`. It links AOT kernels into
  `libfotufilm.so` with no compiler at run time, but only for **x86-64 CUDA and Vulkan**
  (`tools/generate-halide-aot-linux.sh`). On a machine with no GPU it would choose a software
  Vulkan device (llvmpipe). Nothing upstream builds arm64 Linux CPU kernels ahead of time. The
  Android CPU generator (`tools/generate_halide_android.cpp`) is the nearest starting point.

**What I ran.** I used the `swift:6.3.3-noble` arm64 image with Ubuntu 24.04's codec packages
(LibRaw 0.21.2) and the `halide==22` wheel from PyPI as `HALIDE_ROOT`, not the submodule's pinned
commit (`58868f0`, September 2026). The build took 78 s on 12 cores and peaked at 1.5 GB. The
library is 53 MB. A 40-line C driver called the interface above with
`{"edit": {"stock": "gold200", "params": {"ev": 0.3}}}`. The renders were limited to 4 GB of
memory (`--memory 4g --memory-swap 4g`) on an M4 Pro host.

| Input | Output | 8 CPUs, first render | 8 CPUs, warm | 4 CPUs, first | 4 CPUs, warm | Peak memory |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 15 MP JPEG (3449×4368) | 2048 px | 27.0 s | 0.21 s | 38.0 s | 0.42 s | 1.0 GB |
| 15 MP JPEG | full | 28.0 s | 1.29 s | 39.8 s | 2.55 s | 1.4 GB |
| 16 MP Nikon D4 NEF (4940×3292) | full | 29.0 s | 2.00 s | 40.3 s | 3.90 s | 1.5 GB |

Opening the file (decoding) took a further 0.56–0.64 s on 8 CPUs and 0.95–1.35 s on 4.
Engine start-up took 0.55 s.

**The first render is the Halide JIT compiling that film's pipeline variant.** It happens again
for each new variant in the same process. Switching from Gold 200 to Portra 400 cost a second
24 s, and to Tri-X 400 a further 16 s. After that, each variant stays compiled for the life of
the process. The on-disk compiled-kernel cache is macOS-only
(`Sources/FotufilmHalide/FotufilmCompiledCache.h:8`). A server that starts a process per render
would pay 20–40 s every time. It has to keep one warm process, a small sidecar service, and
pre-warm the films in use. Otherwise someone has to build arm64 CPU AOT kernels.

**On uluru (M2, 8 GB; OrbStack VM).** I couldn't measure there. An M2 core is slower than an M4
Pro core, by perhaps a third to a half. The M2 has four performance and four efficiency cores
against the M4 Pro's eight performance cores. Expect roughly **3–6 s per warm full-size render
of a 16–24 MP photo** and **40–60 s per film variant to compile**, all of it CPU-bound. The
VM's GPU isn't visible to Linux, so no Vulkan or Metal help is available. A 1.5 GB peak at
16 MP fits a 4 GB limit. A 45–60 MP raw would need about 4–5 GB at the same rate per pixel,
which is a guess, and could exceed it; Immich's own services also need room. The map gives
the VM 6 GB.

Not verified: a run on uluru itself, the pinned Halide commit (I used the 22.0 release),
LibRaw 0.22.2 on Linux, Fujifilm X-Trans files, and the AOT and llvmpipe route.

## Do browser and server give the same pixels?

Not bit for bit; within a tolerance at best, and only part of that is tested.

- **What is tested.** `tools/test-webgpu-quality.mjs` runs 264 cases across 44 stocks, WebGPU
  against the wasm CPU build. It accepts a linear maximum error ≤ 1e-4 and RMSE ≤ 1e-5, ≤ 1 level
  at 8 bits on at most 0.1 % of samples, and ≤ 4 levels at 16 bits
  (`web/test/quality/metrics.js:26-34`). The recorded run reached 4.4e-6 linear, 1 level and 2
  levels (`webgpu-performance.md:125-126`). Wasm CPU against a native reference is checked only
  when `FOTUFILM_WASM_REFERENCE_OUTPUT` is set (`tools/test-wasm.mjs:82-107`). `fotufilm-parity`
  compares Metal, CUDA, Vulkan and CPU renders of one scene across machines
  (`tools/vulkan-parity/README.md`). None of this runs in CI.
- **Why it is close.** Every backend builds the same graph from `Sources/FotufilmHalide`. The CPU,
  Vulkan and browser paths all draw grain from the same reference inverse-CDF tables. Metal's
  grain shares their statistics but not their exact pattern, so comparisons with the Mac are made
  with grain off (`tools/vulkan-parity/README.md`, "Linux desktop GPUs against the Mac").
- **Where it will differ.** Different compilers and targets (wasm SIMD or WGSL against arm64
  LLVM) give float differences of about a code value. The host steps are separate code: lens
  correction and geometry are JavaScript in the browser (`web/src/lens-correction.js`,
  `lens-plan.js`) and Swift on the server. The decoders differ too: the browser's own JPEG
  decoder against libjpeg-turbo, and LibRaw 0.22.2 in wasm against the server's LibRaw (Ubuntu
  24.04 ships 0.21.2).

For this fork, the browser preview and the server's rendered copy should look the same, but
nothing promises they match byte for byte. To get closer, pin the server's LibRaw to 0.22.2 (the
input review asks for that anyway), keep geometry in one implementation, and add a parity check
between the two renders.

## Licences for a copy into this fork

The code is Apache-2.0 (`LICENSE`; `LICENSING.md:3-7`). The 47 film profiles are CC BY-SA 4.0,
listed in `licenses/FILM-PROFILES.txt:8-54` with hashes in `licenses/FILM-PROFILES.json`. The
editor glyphs (`shared/Glyphs/`, `web/public/glyphs/`) are also CC BY-SA 4.0
(`licenses/GLYPHS.txt:8-10`). Rendering with a profile does not put the output under the
profile's licence (`LICENSING.md:20-22`).

What the copy must carry:

1. **Verbatim:** `LICENSE`, `NOTICE` (Apache §4(d)), `LICENSING.md`, `THIRD_PARTY_NOTICES.md`,
   `licenses/`, and `Sources/FotufilmCore/CameraProfiles/LICENSE` (rawtoaces data, Apache-2.0).
2. **A change notice** on every Apache file changed (§4(b)). No file carries a per-file header
   to keep.
3. **Profile attribution:** credit Fotufilm with https://fotufilm.com, link CC BY-SA 4.0, keep
   the copyright line, and mark changes. Any changed profile that is distributed stays
   CC BY-SA 4.0 (`FILM-PROFILES.txt:62-72`). Keep the profiles as separate data files under
   their own licence; CC lists GPLv3 as a compatible licence for BY-SA 4.0, but not AGPL.
4. **Other data credits:** the BSD-3-Clause xenon table and the CC BY 4.0 sources of the
   reflectance prior (`THIRD_PARTY_NOTICES.md:29-59, 106-142`). Lensfun data, if shipped, is
   CC BY-SA 3.0.
5. **Web deployment:** the `licenses/` folder the web build copies
   (`web/vite.flutter.config.js:38-51`: Halide MIT, Mediabunny MPL-2.0, @hevcjs MIT and others),
   and the LibRaw files in `web/public/raw/` (`tools/build-raw-wasm.sh:49-59`).
6. **LibRaw licence choice.** The web build ships LibRaw under CDDL-1.0, which is incompatible
   with the GPL family. In the AGPL fork, take LibRaw under its **LGPL-2.1** option and ship that
   text. On the server, link LibRaw and libheif (LGPL) dynamically, as the engine already does.
7. **Linux binary:** the Halide MIT notice where AOT kernels are linked, and each system
   library's copyright file (`THIRD_PARTY_NOTICES.md:211-227`).
8. **Trademarks:** "Fotufilm", "MUA Studio" and their logos are not licensed
   (`LICENSING.md:69-73`; `NOTICE:10`). Remove the app icon, logo and tagline images and don't
   present the editor as Fotufilm. Naming Fotufilm in the attribution is required. Film names may
   only identify stocks (`FILM-PROFILES.txt:76-77`).

## Sources

- Engine at `98f36ef`: `Sources/FotufilmEditModel/EditorControlCatalogue.swift`,
  `Sources/FotufilmHalide/` (`Stages/`, `Graph/Frame.h`, `README.md`,
  `FotufilmHalideLinux.cpp`), `Sources/FotufilmCore/Pipeline.swift`,
  `Sources/FotufilmHost/` (`CInterface.swift`, `HostEngine.swift`, `HostDeveloper*.swift`,
  `HostPlatform+Linux.swift`), `Sources/CFotufilmHost/include/fotufilm.h`,
  `Sources/fotufilm/main.swift`, `Package.swift`, `tools/build-wasm.sh`,
  `tools/build-webgpu-wasm.sh`, `tools/build-raw-wasm.sh`,
  `tools/build-desktop-engine-linux.sh`, `tools/generate-halide-aot-linux.sh`,
  `tools/webgpu-performance.md`, `tools/vulkan-parity/README.md`, `web/src/`,
  `web/test/quality/metrics.js`, `docs/rendering-integration.md`, `docs/support.html`,
  `docs/documentation.html`, `flutter/README.md`, `.github/workflows/ci.yml`, `LICENSE`,
  `NOTICE`, `LICENSING.md`, `THIRD_PARTY_NOTICES.md`, `licenses/`.
- Halide releases: `github.com/halide/Halide/releases`.
