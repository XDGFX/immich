# Fotufilm's Vogel engine, and whether the darkroom should follow it

Read on 2026-12-09 from `DhaliwalX/fotufilm-engine` at `21b968a` (main). Our engine is Fotufilm at
upstream `98f36ef8` (2 Dec 2026, `engine/README.md` on `spec-27-fotufilm-editor`). Terms follow
`GLOSSARY.md`. **Fact** means read in upstream's code, commits or PRs. **Inference** means my
reading of them.

## Answer

Vogel is a second film engine written from scratch, not a rewrite of the Halide one. It is a
GPU-only C++/Slang engine, built first for Apple Metal, and has been public for two days. Upstream
ships it as an opt-in **Beta** next to Halide. Halide is still the default in the Mac app, the
browser editor and the Resolve plugin. Nothing upstream says Halide is going away.

Vogel can't do what our darkroom needs. It has no Linux or CPU renderer, so `immich-render` couldn't
make saved copies with it, let alone bit-identical ones. In the browser it reads every frame back
to the CPU, which is the step our Firefox work removed. It also has no hooks for our stages.
**Recommendation: keep building on Halide.** Don't switch, and don't wait for Vogel either. Look
again when one of the triggers under [When to look again](#when-to-look-again) happens.

## 1. What Vogel is, and why it was built

### Facts

- **It arrived as one squashed PR**, #374 (`ee6c569`, 7 Dec 2026): 126 files and +39,435 lines. The
  PR was opened at 15:23 and merged at 15:38 UTC with no review comments. No public branch holds its
  history (`git log --all -- film-engine` finds 5 commits, all on 7 Dec). Three follow-ups landed
  the same day: `b06d091` (new grain), `e3339bc` (browser runs the C++ engine through WASM) and
  `21b968a` (fixes the browser engine's colours). One author wrote all of them (DhaliwalX, also
  credited as Pushpinder Singh).
- **Architecture** (`film-engine/README.md`):
  - "Single-Source Slang GPU (46 shaders, zero CPU rendering backend)". The shaders compile with
    `slangc` to Metal `.metallib` and to "core-baseline WebGPU (`.wgsl`, `requiredFeatures: []`)".
  - "Native C++ `IGpuDevice` execution is implemented for Apple Metal … a C++ `IGpuDevice`
    WebGPU/Vulkan host backend is deferred to a future platform milestone."
  - The film data ships as FlatBuffers asset packs (`.ffpack`) with 81-band spectral data.
  - It exposes a C99 ABI (`include/film/capi/film_capi.h`) and three session types: `StillSession`
    (caches the developed film across previews, ROIs and exports), `RollSession` (calibrates a whole
    roll) and `StreamSession` (video, "zero steady-state GPU texture or pool allocations").
  - Its pipeline has one shared intermediate, `DevelopedFilm`. Both the film simulator and the film
    scanner write it, and the print, paper, digital and direct-view outputs read it.
  - The only CPU code is a test oracle, `FilmTestOracle` ("test-only scalar FP64"). It isn't a
    renderer.
- **Stated performance** (README, Apple M4 Pro, 3840×2160, Metal): a cached colour re-print takes
  1.42 ms, and a full spatial colour stream frame takes 12–14 ms (70–83 fps). Upstream gives no
  browser or WebGPU numbers.
- **What it does that Halide doesn't**, as claimed in `ee6c569`, `b06d091` and the README:
  - a "physical micro-emulsion" grain model (crystal-size ladder, FFT dye clouds, Boolean silver);
  - cross-frame `RollSession` calibration;
  - a zero-allocation 4K video session;
  - one `DevelopedFilm` contract shared by simulation and scanning;
  - Cineon Log output.

  `ee6c569` also claims "full editor control parity" with Halide.
- **How its output compares.** PR #374 reports "Halide vs Vogel Cineon Log parity `< 0.21 CV`
  across stocks", plus GPU-versus-FP64 oracle checks of 0.027–0.030 ΔE00 mean. No photo-level
  Halide-versus-Vogel comparison is published. The Mac app has a "temporary side-by-side Halide vs
  Vogel swipe compare" (`flutter/lib/ui/workspace/toolbar.dart:179-180`,
  `engine_compare_overlay.dart:1`).
- **Why it was built.** Upstream gives no stated reason or roadmap: nothing in the README, the
  commits, PR #374 or any issue (the issue tracker has no Vogel or Slang issue). The top-level
  README doesn't mention Vogel. The only other doc to name it is `resolve/README.md:160-163`.

### Inference

The motivation looks like real-time 4K video on Apple GPUs, mainly the DaVinci Resolve plugin.
The README's benchmarks are all 4K stream frames, the grain commit is titled "4K60", and the last
two Halide commits before Vogel were attempts to speed up 4K Resolve Metal rendering (`87a3f46`,
`10eed5d`). A Slang engine also gives one source for Metal and WGSL, where Halide needs patched
WebGPU and Vulkan back ends (upstream carries 14 `tools/halide-*.patch` files). Upstream hasn't
said any of this.

## 2. Is it replacing Halide?

### Facts

- **Where the work went since 1 November.** Upstream has 44 commits since then, and 9 of them
  touch `Sources/FotufilmHalide`. The last is `6925ee5`, on 4 Dec. All 5 commits from 7 Dec on are
  Vogel, and none touches Halide. November's work was spread across Halide colour science (negative
  scans #353, #355, #358; DIR couplers #352), Resolve performance (#359, #368) and app UI.
- **Default engine**: Halide everywhere.
  - Mac app: `Sources/FotufilmHost/HostEngine.swift:234` defaults to `.halide`, and
    `flutter/lib/model/settings.dart:52` sets `'renderEngine': 'halide'`. Vogel is listed only when
    it is linked, as "Vogel (Metal, Beta)" (`HostPlatform.swift:75-78`).
  - Browser: `web/src/render-session.js:155` sets `this.renderEngine = 'halide'`. The test
    `web/test/editor/vogel-engine.test.js` asserts that default. `?engine=vogel` turns Vogel on
    (`web/src/flutter-bridge.js:38-41`).
  - Resolve plugin: "the default **Halide** engine and the **Vogel (Beta)** GPU engine"
    (`resolve/README.md:162-163`).
  - The Swift package builds without Vogel when `film-engine/build/` is absent or
    `FOTUFILM_DISABLE_VOGEL=1` (PR #374).
- **Deprecation**: upstream has made no statement. `git grep` finds no "deprecat", "retire" or
  "sunset" near "halide". In `ee6c569` the browser's Halide backend was renamed for display to
  `Legacy/WebGPU` or `Legacy/WASM` (`render-session.js:169-170`), and Vogel's errors say "switch to
  Legacy in Settings". "Legacy" already named the non-Vogel path at `98f36ef`
  (`render-session.js:614`), so the word isn't new.
- **Our upstream PRs**: #376–#379 (WebGPU tiles to 12 MP, the GPU status on the page, 8 storage
  buffers, the OffscreenCanvas present) are open. They have no maintainer response, only the bot's
  "from a fork" note.

### Inference

Vogel is plainly where upstream's effort is going right now. But it is two days old, labelled Beta
and off by default, and Halide still runs every surface that Vogel doesn't cover (see §3 and §4).
"Replacing Halide" is a plausible long-term aim. It isn't a stated or near-term one. The "Legacy"
label is a weak hint of intent, not a decision.

## 3. Vogel in the browser

### Facts

- **WebGPU only, and it never falls back.**
  - `VogelWebGpuDeveloper.create()` throws if `navigator.gpu` or an adapter is missing ("no
    fallback to CPU", `web/src/vogel-webgpu-developer.js:274-291`). The file's header says device
    loss and shader errors throw "rather than silently falling back to Halide WASM/CPU".
  - The device is requested with `requiredFeatures: []` and no `requiredLimits`, so the device has
    WebGPU's default limits.
- **How it runs**:
  - The C++ engine is compiled to `vogel.wasm` with Emscripten and `-sASYNCIFY=1`
    (`film-engine/CMakeLists.txt:202-219`).
  - Its WebGPU back end (`film-engine/src/compute/webgpu_backend.cpp`, added in `e3339bc`) calls
    the browser's WebGPU API through `EM_JS`/`EM_ASYNC_JS`. It isn't Dawn, and it doesn't build
    natively.
  - The shaders are Slang compiled to WGSL at build time. The `.ffpack`, the WGSL files and the
    wasm are copied into `web/public/vogel/` (`tools/sync-web-vogel.py`).
- **Firefox**: upstream says nothing about Firefox for Vogel. Fotufilm's editor has run its
  WebAssembly build in Safari and Firefox since `cc75da3` (#350).
- **Storage-buffer limit: no problem.** Vogel keeps its images in textures. A count of
  `StructuredBuffer` declarations finds no shader with more than two
  (`DevelopFinalizeEmulsionU16.slang` and the emulsion-pitch shaders). That is well inside the
  default of 8 that our `25881bb6a` patch had to fit Halide's kernels into.
- **Frame-size limit**: frames larger than `device.limits.maxTextureDimension2D` throw
  (`vogel-webgpu-developer.js:602-606`). With default limits that is 8192 px.
- **Features missing in the browser**: Pipeline Walk ("only supports full-pipeline rendering") and
  scanned-negative printing ("does not yet support browser scanned-negative printing"), per
  `render-session.js:620-629`.
- **API**:
  - JS calls `VogelWebGpuDeveloper.create()` once, which loads the wasm, the full catalogue pack,
    the reflectance prior and every WGSL module.
  - Each frame calls `develop({ source, stockId, mediumId, controls, output: { region, bitDepth } })`.
  - Inside, `develop` fills a flat array of `double` parameter slots (`SLOT` in
    `vogel-webgpu-developer.js:18-…`, mirrored by `ParamSlot` in `film-engine/src/wasm/vogel_wasm.cpp`)
    and calls `vogel_render_still` through `ccall(..., { async: true })`.
  - The wasm exports are create/destroy, stock queries, `vogel_set_input_rgba8` and
    `vogel_set_input_rgba32f`, the descriptor setters and `vogel_render_still`. It has no hook,
    present or texture-interop entry point.
  - `render-session.js` sends the same controls to either engine. `flutter-bridge.js` adds only
    `setRenderEngine` and the `?engine=` switch.
- **Per-frame work** (`vogel-webgpu-developer.js:612-640, 1000-1030`; `vogel_wasm.cpp:607-660`):
  1. `source.read()` of the **whole** frame on every develop, then a sampled hash on the CPU.
  2. Upload only when the hash changes.
  3. `ff_still_render`, which reuses the cached `DevelopedFilm` when only print-side controls moved.
  4. `ff_surface_readback_host`, a `mapAsync` readback of the output region into the wasm heap.
     16-bit output also converts each value from half-float on the CPU.
  5. A copy into a fresh `Uint8ClampedArray` or `Uint16Array`.

  Our PR #379 notes that "Presenting Vogel frames would be a follow-up". No present path exists
  upstream.

### Inference: per-frame cost in Firefox

Our own code records that in Firefox "buffer reads take about 100 ms"
(`engine/fotufilm/web/src/engine.js:1017-1020` on `spec-27-fotufilm-editor`). Avoiding that read
is why the darkroom draws straight into an `OffscreenCanvas` and reads back only a small, detached
sample. Vogel reads back the whole frame every time, waits on it, and adds a full CPU read of the
source and an Asyncify round trip. In Firefox that would likely cost at least the ~100 ms we
removed on each frame, whatever the GPU time. Two things could make Vogel faster than Halide on the
GPU itself: `StillSession`'s cached re-print (1.42 ms at 4K on an M4 Pro) for print-side sliders,
and its lighter binding layout. The readback would still dominate in Firefox until Vogel gets a
present path. In Chromium, where readback is cheaper, it would probably be competitive. That is
unmeasured.

### Measuring it

I didn't measure it, because it wouldn't fit in an hour:

- No built Vogel web assets are published. `.github/workflows/ci.yml` doesn't build `film-engine`.
- None of `slangc`, `flatc`, `cmake` or `emcc` is installed here.
- The CMake shader target always calls `xcrun metal`.

It would take, roughly 2–4 hours:

1. A Linux container with `slangc` (shader-slang release), `flatc`, CMake and Python. Run
   `film-engine/tools/compile_slang_shaders.py --no-metal` directly for the WGSL, and
   `tools/ffpack_import.py` for `full_catalog.ffpack` from `Sources/FotufilmCore/Stocks` and
   `Vision2383PrintSpectra.swift`.
2. An `emscripten/emsdk` container: `emcmake cmake film-engine && cmake --build . --target vogel_wasm`.
3. `tools/sync-web-vogel.py` into a scratch `web/public/vogel/`.
4. A harness page that imports `vogel-webgpu-developer.js` (it also pulls in `engine.js` and
   `color-controls.js`) and times `develop()` on one of upstream's own fixtures. Run it in headed
   Playwright Firefox and Chromium beside the Halide WebGPU path, at preview size and 4K.

The riskiest step is 2. The WASM path is two days old and no CI runs it.

## 4. What switching would mean for us

### What we'd gain (inference unless cited)

- **Upstream maintenance**: only if Vogel becomes upstream's main engine. Today it is Beta, and
  Halide still gets fixes (`10eed5d`, `6925ee5` in the week before).
- **Matching the Mac app**: no gain today. The Mac app's default is Halide, so our Halide path is
  what matches it.
- **Speed**: possibly, on the GPU, for print-side changes (cached `DevelopedFilm`). Probably a loss
  in Firefox until Vogel can present without a readback (§3).
- **New looks**: the physical grain model, `RollSession` and Cineon Log. Each would change the look,
  so under ADR 0002 each would be a new process version.

### What we'd lose or redo (facts from `engine/README.md` on `spec-27-fotufilm-editor`, sizes measured there)

| Ours, built on Halide | With Vogel |
|---|---|
| The `pre_film`, `post_print` and post-film hooks (`Immich/Hooks.h`) and our per-pixel stages: calibration, Contrast, Whites/Blacks, tone curve, HSL, B&W mix, split toning, vignette, grain after the print (`Immich/Stages.h`), plus an 846-slot config block | Vogel has no hook. These would be rewritten as Slang shaders inside Vogel's graph (patching its `FilmGraph`), or as our own WebGPU passes on its output. The output is display-encoded and read back, so the second needs a new API. |
| Masks (`Immich/Masks.h`, 485 lines, double-precision, "every host agrees") | Rewrite, or apply outside Vogel, as above. |
| The scene pass: NR, texture, clarity, dehaze, sharpening, halation (`Immich/Detail*.h`, ~870 lines) and geometry (`Immich/Geometry*`, ~245 lines) | These run on the scene **before** the film, on our own worker. They could feed `vogel_set_input_rgba32f` (scene-linear Rec.2020) largely unchanged. Halation would clash with Vogel's own halation. |
| The 8-storage-buffer fix (`25881bb6a`) | Not needed (§3). |
| The OffscreenCanvas present and detached sample (`9d28cfa6a`, `727341433`, PR #379) | Has to be rebuilt in Vogel's C++/JS back end. Without it, Firefox regresses. |
| `immich-render` on arm64 Linux: Fotufilm's C host, Halide CPU kernels, saved copies bit-identical to the browser, golden renders | **No equivalent.** Vogel has no CPU or Linux renderer ("zero CPU rendering backend"). Its only native back end is Metal, and its WebGPU back end works only inside a browser. A Linux path would mean writing the "deferred" Vulkan/WebGPU `IGpuDevice` (e.g. on Dawn) and giving uluru a GPU. Even then, GPU float output wouldn't be bit-identical across browser and server. |
| Process version 1 and its goldens (ADR 0002) | Edits made on Halide must keep rendering on Halide. Under ADR 0002 a switch would *add* Vogel as a new process version without removing Halide, so we'd ship both engines. ADR 0002 rejects exactly that cost ("~19 MB in the browser" per build). |
| Input fixes, codecs, camera profiles, lens data, the request translator | Mostly unaffected: they live in the codecs and `engine/request/`. The slot plumbing in `engine.js`/`WebNativeEdit.swift` would be redone against Vogel's `SLOT` table. |

### Is there a Linux or CPU path for server-side rendering?

No (fact): see the README quotes in §1 and `film-engine/CMakeLists.txt:152-162`, which builds
`FilmCompute` only `if(APPLE OR EMSCRIPTEN)`. The Resolve plugin's "CPU" mode moves CPU buffers in
and out but still renders on Metal (`resolve/VogelOfxRenderer.cpp:469-483`).

### Rough size (inference)

About ~2,100 lines of our Halide C++ (`Immich/*`, `FotufilmImmichDetail.h`) are tied to Halide's
graph, plus ~30 changed Fotufilm files. A browser-only switch would be several weeks:

- port the post-film stages and masks to Slang or WGSL and wire them into Vogel's graph;
- add a present path;
- rebuild parity tests against a new reference.

The server side can't be sized until upstream, or we, write a non-Apple native back end. That is a
GPU back end in C++ plus a GPU on the server. It would also give up the bit-identical guarantee,
so ADR 0001's "one source for browser and server" would need rethinking.

## When to look again

Check upstream for any of these:

1. Upstream makes Vogel the default (`settings.dart` `renderEngine`, `render-session.js:155`), or
   drops "Beta".
2. Upstream stops fixing Halide or says it is deprecated.
3. A Vulkan, Dawn or CPU `IGpuDevice` lands in `film-engine/src/compute/`.
4. Vogel's browser path presents to a canvas without a full readback.
5. Vogel exposes a hook or custom-pass API in `film_capi.h`.

Meanwhile, keep our pre-film work (the scene pass and geometry) independent of Halide where that is
cheap, because it is the part that could move as it is.
