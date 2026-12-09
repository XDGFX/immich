# Fast interactive editing: what established editors do, and what it means for the darkroom

December 2026. The question: which tricks do Lightroom, Capture One, darktable, RawTherapee, ART,
vkdt and others use to feel fast, which of them the darkroom lacks, and which are worth doing. The
darkroom code checked is `origin/spec-27-fotufilm-editor`; paths below are on that branch.

**Sources.** Adobe's help pages refuse automated fetches, so their quotes come from Wayback Machine
copies of the same URLs (December 2025 to January 2026). Capture One's support site refuses them
as well, and no archived copy was read; claims marked † come from search-engine excerpts of those
pages. No first-party engineering writing on rendering was found from VSCO, and Darkroom's is
thin (see 10).

**What "match" means here.** The engine's goldens pass a render that lands within one 8-bit level
of the recorded one (`engine/README.md`, "What `goldens.mjs check` does").
The rule is that the settled frame and the saved copy agree. A technique that changes only frames
drawn during a drag carries no risk, provided the settled frame is drawn again on the exact path.

## Where our time goes

- **Detail drags are bound by the scene pass.** At 110–260 ns a pixel, a 1600 × 1067 drag frame
  (1.7 MP) costs 0.19–0.44 s. A settled frame at a 5 MP screen size costs 0.55–1.3 s. That accounts
  for the 0.8–1.6 s observed. The pass runs in one worker (`engine/web/scene-pass.js`), on one
  core, with SIMD.
- **Film drags are close to the Mac app in Chromium (40 against 38 fps), but not in Firefox (25).**
  The film side is not where the big gap is.
- **The first frame takes 5 s and the GPU needs 7–10 s.** Fotufilm's own notes measure "editor
  warmup to Ready" at 1.4 s on a first visit, after per-kernel WGSL compilation
  (`engine/fotufilm/tools/webgpu-performance.md`, "Startup"). So most of our 7–10 s is probably
  spent somewhere other than shader compilation. This needs measuring before choosing a fix (see 8).

## Techniques

Each technique gives who uses it, whether we do it, the benefit for us, the effort (S, M or L) and
the risk to the match rule.

### 1. Proxies ("smart previews") and the resolution edits run at

- **Lightroom Classic:** Smart Previews are "a lightweight, smaller, file format, based on the
  lossy DNG file format", and "you can perform all edits that you would perform on the original
  file" ([Adobe](https://helpx.adobe.com/lightroom-classic/help/lightroom-smart-previews.html)).
  Their 2560 px long edge, and the Performance preference "Use Smart Previews instead of Originals
  for image editing", are documented only in Adobe community answers that excerpts quote
  ([Adobe community](https://community.adobe.com/t5/lightroom-classic-discussions/use-smart-previews-instead-of-originals-for-image-editing-doesn-t-work/td-p/14720814)).
- **Lightroom Classic's Camera Raw cache** keeps decoded raw data between sessions. Previews are
  "a little faster if the original image data is in the" cache, and its default is 5 GB
  ([Adobe](https://helpx.adobe.com/lightroom-classic/kb/optimize-performance-lightroom.html)).
- **Capture One†:** the "preview image size" sets the viewer's resolution, and a value that doesn't
  match the monitor slows preview generation
  ([Capture One](https://support.captureone.com/hc/en-us/articles/360002404937)).
- **vkdt:** processes at full resolution by default. `intgui/lod:2` renders "exactly at the
  resolution of your screen" ([vkdt README](https://github.com/hanatos/vkdt)).
- **We:** edit at 1600 px (800 px when slow) and settle at screen size
  (`web/src/lib/darkroom/preview-renderer.ts`). Every open downloads and decodes the full original
  in WASM (`DarkroomPreview.svelte`, `AssetMediaSize.Original`).
- **Benefit:** a server-made scene-linear proxy, of about 2560 px, written at upload, would let the
  browser skip downloading and decoding the raw for the first frame and for drags. It is likely
  most of the 5 s, but that is unmeasured. A decoded-raw cache in IndexedDB or OPFS would also speed
  up re-opening the same photo.
- **Effort:** M for the proxy (a server job, storage, and a new engine source type). S–M for the
  browser cache.
- **Risk:** low if drag frames come from the proxy and the settled frame is still rendered from the
  original. It is medium if the proxy also feeds the settled frame: the server would have to render
  from the same proxy, or the proxy's downscale would have to equal the browser's own.

### 2. Progressive refinement: low resolution first, visible region first

- **Adobe's patent** describes exactly this. It covers displaying "the low resolution proxy result
  while the second processor determines the higher resolution result". The calculated portions "can
  be composited with the lower resolution proxy result" as they arrive (US 8,885,208, filed 2006,
  [Google Patents](https://patents.google.com/patent/US8885208)).
- **Display-aware editing** (Jeong, Johnson, Yu, Kautz, Pfister and Paris of Adobe) uses operators
  that "process only the visible data", so cost "depends on the display resolution and not the
  actual input image resolution"
  ([paper](https://people.csail.mit.edu/sparis/publi/2011/iccp_display/Jeong_11_Display-aware_Image_Editing.pdf)).
- **darktable's darkroom pipe** processes "only … the pixels that are visible on-screen – known as
  the 'region of interest' (ROI)"
  ([manual](https://docs.darktable.org/usermanual/stable/en/darkroom/pixelpipe/the-pixelpipe-and-module-order/)).
  vkdt pairs a partial ROI with "a context buffer (preview pipe)" for nodes that need the whole frame
  ([vkdt pipe readme](https://github.com/hanatos/vkdt/blob/master/src/pipe/readme.md)).
- **We:**
  - We drop to 800 px under load.
  - The loupe renders a region only (`web/src/lib/darkroom/region-render.ts`).
  - While a grid stage (clarity, dehaze, halation) is on, a region falls back to a scaled-up whole
    frame until the grids are built. The grids are vkdt's "context buffer" by another name.
  - We never show an 800 px frame first and refine it once the pointer stops.
- **Benefit:** on release, show the 800 px frame at once and refine to screen size. Perceived settle
  time falls to that of a drag frame. Building the grids once from a low-resolution whole frame,
  then reusing them for any region, would end the loupe's "scaled" fallback.
- **Effort:** S for the two-step settle. M for low-resolution grids.
- **Risk:** none for the two-step settle, since the final frame is unchanged. Low-resolution grids
  change pixels unless the saved copy builds its grids the same way. The engine already solves
  spatial slots at a fixed ladder of sizes (`engine/README.md`, "Browser and Linux parity"), so
  this is a parity change to prove, not a new kind of risk.

### 3. Per-stage caching and pipeline invalidation

- **darktable** caches each module's output under "a hopefully unique hash from the complete module
  stack up to the module-th, including the roi"
  ([pixelpipe_cache.h](https://github.com/darktable-org/darktable/blob/master/src/develop/pixelpipe_cache.h)).
  It marks some cache lines "important", so the module being edited keeps its input
  (`dt_dev_pixelpipe_important_cacheline`,
  [pixelpipe_cache.c](https://github.com/darktable-org/darktable/blob/master/src/develop/pixelpipe_cache.c)).
- **vkdt** compiles the graph to "one compute shader per node", all on the GPU
  ([pipe readme](https://github.com/hanatos/vkdt/blob/master/src/pipe/readme.md)).
- **We already do most of this:**
  - The scene pass keeps "the last result per source … for the same values and rect", so film
    drags skip it (`engine/web/scene-pass.js`).
  - The grids are kept by scene, not by sharpening or noise reduction, so those sliders skip the
    grid rows.
  - The GPU keeps the input buffer "while the source and region are unchanged"
    (`webgpu-performance.md`).
- **Gap:** the scene pass is one block. Moving sharpening reruns noise reduction, and the reverse.
  Splitting it into cached sub-stages, darktable-style, would let the last detail stage run alone.
- **Benefit:** moderate for the sharpening and texture sliders only. Most of the cost is in noise
  reduction and the grids.
- **Effort:** M (a Halide graph split and the cache keys).
- **Risk:** none if each stage stores full float output.

### 4. Baking global colour, tone and the film look into a 3D LUT on the GPU

- **The classic reference** reduces "the entire color-correction process … to a single (3D) texture
  lookup". It substitutes "a lattice of only 32x32x32" for full-image processing, at "a speedup of
  approximately 100 times". Its limits: "A pixel's computation must be independent of the spatial
  image position", and the transform "must be reasonably continuous" (Selan, GPU Gems 2 ch. 24,
  [NVIDIA](https://developer.nvidia.com/gpugems/GPUGems2/gpugems2_chapter24.html)).
- **HDRnet** extends the idea to local edits. It computes affine colour transforms "in bilateral
  space" from a low-resolution input and applies them at full resolution, "in milliseconds" on a
  phone (Gharbi et al., SIGGRAPH 2017, [project page](https://groups.csail.mit.edu/graphics/hdrnet/)).
- **Fotufilm already does this.** Its realtime schedule uses `tabulated_curves`, `table_grain` and
  half-precision tables, including `kStillFastHalfTetra`
  (`Pipeline/GpuBackend.h`, `Pipeline/Gpu.h`). The Mac host asks for it during interactive playback
  and falls back to the reference schedule (`HostDeveloper+Metal.swift`). Its own comment says
  realtime "may still use tabulated curves and grain".
- **We:** ship only the exact schedule to the browser. The film's spatial stages (grain, halation,
  couplers, diffusion) mean a single LUT cannot replace it. Only the per-pixel tail can be baked.
- **Benefit:** probably the main lever for Firefox's 25 fps film drags, though that is unmeasured.
  Less is to be gained in Chromium, which already matches the Mac app.
- **Effort:** M. It needs extra WGSL variants, which bring more download and compile time.
- **Risk:** none if only drag frames use it. Used for settled frames, it would need the Linux host
  to use the same tables. It would also need the interpolation done in shader arithmetic, not
  hardware texture filtering, whose sub-texel precision is implementation-defined (Vulkan's
  `subTexelPrecisionBits` may be as low as 4,
  [Vulkan limits](https://docs.vulkan.org/spec/latest/chapters/limits.html)).

### 5. Instant open from the embedded preview, and pre-decoding neighbours

- **Lightroom Classic:**
  - Minimal previews are "the small, low-resolution JPEG previews embedded in the photos".
  - Standard previews "use the Camera Raw engine … so, they sometimes appear different"
    ([Adobe](https://helpx.adobe.com/lightroom-classic/kb/optimize-performance-lightroom.html)).
- **darktable:** extracting an embedded thumbnail "is usually very fast", but it does "not represent
  darktable's 'view'", and is replaced on opening in the darkroom
  ([manual](https://docs.darktable.org/usermanual/stable/en/lighttable/digital-asset-management/thumbnails/)).
- **Apple's patent** first displays "a regular thumbnail image as the larger master is being loaded"
  (US 8,185,822, [Google Patents](https://patents.google.com/patent/US8185822)).
- **ART** keeps a configurable number of decoded images ("Inspect → Maximum number of cached
  images") ([ART](https://artraweditor.github.io/GUIPerformanceTuning)).
- **No first-party document** was found for Lightroom pre-decoding the next photo in Develop.
- **We:**
  - We show Immich's server preview until the first developed frame (`DarkroomPreview.svelte`;
    `darkroom-ui-audit.md` finding 16 notes the visible jump).
  - Immich's viewer preloads the next and previous previews
    (`asset-viewer/PreloadManager.svelte.ts`).
  - The darkroom pre-decodes nothing.
- **Benefit:**
  - Start the original's download, and the engine's warm-up, when a raw is opened in the viewer,
    before Edit is pressed.
  - In the filmstrip, decode the next photo in the background. Memory bounds this: a 24 MP float
    RGBA frame is about 384 MB.
- **Effort:** S for the viewer prefetch. M for neighbour decoding.
- **Risk:** none.

### 6. Detail and noise reduction only at 1:1, or in a loupe

- **Camera Raw:** for noise reduction, "first zoom in on the preview image to at least 100% to see
  the noise" reduction previewed
  ([Adobe](https://helpx.adobe.com/camera-raw/using/sharpening-noise-reduction-camera-raw.html)).
- **RawTherapee:** tools marked 1:1 say "The effects of this tool are only visible at a preview
  scale of 1:1 or more". This is quoted on the
  [pixls forum](https://discuss.pixls.us/t/how-do-you-deal-with-the-1-1-modules-in-rawtherapee/14945/9),
  because RawPedia's pages 404 to automated fetches.
- **darktable:** the darkroom view "appears over-sharpened compared to a full-sized export" for
  diffuse or sharpen, denoise and local contrast. Its cut-down pipe "excludes some long-running
  modules (like diffuse or sharpen) in order to improve responsiveness"
  ([manual](https://docs.darktable.org/usermanual/stable/en/darkroom/pixelpipe/the-pixelpipe-and-module-order/)).
- **We:** the 1:1 loupe opens "when a Detail control is used" (`DetailLoupe.svelte`), but the
  fitted view also reruns the whole scene pass on every detail change.
- **Benefit:** while a detail slider is dragged, render the loupe region only (about 0.3 MP at
  1:1, so 35–80 ms of scene pass at our per-pixel cost). Redraw the fitted view on release. With a
  grid stage on, the region needs the grids, which sharpening and noise reduction don't invalidate
  (3). This is the largest single win for the least work.
- **Effort:** S.
- **Risk:** none. Only what is drawn during the drag changes.

### 7. Multi-threading, and the GPU/CPU split

- **Lightroom Classic** uses the GPU "to speed up tasks of displaying and adjusting images"
  ([Adobe GPU FAQ](https://helpx.adobe.com/lightroom-classic/kb/lightroom-gpu-faq.html)).
- **Capture One†** has separate "Display" and "Processing" hardware-acceleration settings
  ([Capture One](https://support.captureone.com/hc/en-us/articles/360002484457)).
- **darktable's default OpenCL profile:** "the GPU processes the center view pixelpipe; the CPU
  processes the preview pipe"
  ([manual](https://docs.darktable.org/usermanual/stable/en/preferences-settings/processing/)).
- **vkdt:** "all processing is done in glsl shaders/vulkan" ([README](https://github.com/hanatos/vkdt)).
- **ART:**
  - It threads its heavy tools across all cores.
  - Its Vulkan GPU path covers "only a few tools".
  - Its results "are not required to be bit-identical" between GPU and CPU
    ([ART](https://artraweditor.github.io/GUIPerformanceTuning)).
- **Halide:** the `wasm_threads` target feature gives "a normal pthread-based thread pool". It
  needs Emscripten's `-pthread`
  ([Halide WebAssembly doc](https://github.com/halide/Halide/blob/main/doc/WebAssembly.md)).
- **Browser requirements:**
  - Shared memory needs `Cross-Origin-Opener-Policy: same-origin` with
    `Cross-Origin-Embedder-Policy: require-corp` or `credentialless`
    ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/Window/crossOriginIsolated),
    [web.dev](https://web.dev/articles/webassembly-threads)).
  - Without that, `crossOriginIsolated` is false.
- **We:** the scene pass is single-threaded WASM SIMD in one worker. The film runs on WebGPU.
- **Benefit (threads):** the scene pass is a Halide stencil graph over tiles, the shape Halide
  parallelises well. Our expectation, not a measurement, is 4–8× on a machine with 8–10 cores. That
  would make every detail change and every settle faster, including the loupe.
- **Effort (threads):** M.
  - Rebuild the scene-pass WASM with `wasm_threads` and `-pthread`.
  - Serve COOP and COEP from the Immich server.
  - Check every cross-origin resource the web app loads (for example, map tiles) under
    `credentialless`.
  - COOP and COEP apply per document, and SvelteKit navigates without reloading. So the whole app
    needs the headers, or the darkroom needs its own document.
- **Risk (threads):** low. Parallel loops over independent tiles compute the same values. Verify
  with the existing parity test, and watch for any parallel reduction.
- **Benefit (scene pass on WebGPU, as vkdt and darktable do):** larger still. The film's 1600 px
  drag frames already run at 40 fps there.
- **Effort (WebGPU):** L.
- **Risk (WebGPU):** medium. Parity with the Linux host must be proved again, as it was for the film.

### 8. Shader and pipeline warm-up, and caching

- **The WebGPU spec** expects that "user agents will have compilation caches for the result of
  expensive compilation", and that "the system's GPU driver may also have its own cache"
  ([WebGPU §2.2.4](https://www.w3.org/TR/webgpu/)). It has no pipeline-cache API.
- **Chrome 117:** pipelines with `layout: "auto"` "now take advantage of caching mechanisms in
  Chrome" ([Chrome](https://developer.chrome.com/blog/new-in-webgpu-117)).
- **Our tree:**
  - It carries `halide-webgpu-pipeline-cache.patch` and `halide-webgpu-kernel-modules.patch`.
  - Fotufilm measured a cold warm-up of 1.4 s after splitting kernels, against 24.6 s before.
  - The CPU fallback bridges the gap (`webgpu-performance.md`).
- **Benefit:**
  - First, measure what our 7–10 s is. If it is download, instantiation or the first raw decode,
    prefetching from the viewer (see 5) hides it.
  - If it is compilation, compile the pipelines with `createComputePipelineAsync` at idle, once
    the app has loaded, so the browser's cache is warm before the darkroom opens.
- **Effort:** S to measure. S–M to pre-warm.
- **Risk:** none.

### 9. How interactive quality differs from export quality

- **darktable:**
  - "The export pixelpipe processes the full-sized image at full quality".
  - The thumbnail pipe's optimisations "impact image quality".
  - "High quality" darkroom mode "processes the entire image using the export pixelpipe and only
    downscales for display at the end"
    ([manual](https://docs.darktable.org/usermanual/stable/en/darkroom/pixelpipe/the-pixelpipe-and-module-order/)).
  - Export's "high quality resampling" processes "in full resolution and only downscaled at the
    very end … will always be slower"
    ([export](https://docs.darktable.org/usermanual/stable/en/module-reference/utility-modules/shared/export/)).
  - OpenCL "fast mode" trades "reduced precision" for speed
    ([processing](https://docs.darktable.org/usermanual/stable/en/preferences-settings/processing/)).
- **ART:**
  - Below 100% zoom it can use a "quick demosaicing algorithm" and lower-quality resampling.
  - It defers preview updates by 100 ms, or 200 ms for slow tools.
  - It can "abandon a preview computation that has become stale"
    ([ART](https://artraweditor.github.io/GUIPerformanceTuning)).
- **Camera Raw** can apply sharpening "to all images or just to previews"
  ([Adobe](https://helpx.adobe.com/camera-raw/using/sharpening-noise-reduction-camera-raw.html)).
- **We:**
  - Stale renders are already dropped (`ScenePassSuperseded`, `superseded` in
    `DarkroomPreview.svelte`).
  - Size is our only quality lever during a drag.
  - The match rule rules out darktable-style approximation in settled frames, but not in drag
    frames. Sections 2, 4 and 6 all use that freedom.

### 10. Other findings

- **Darkroom (iOS):** rebuilt its renderer because "as the complexity of the rendering pipeline
  grows, it can start affecting the responsiveness of the interface", so the pipeline runs apart
  from the UI ([Darkroom blog, 2020](https://darkroom.co/blog/2020-03-new-renderer)). We already
  render off the main thread, in workers and on WebGPU.
- **VSCO's** engineering blog covers on-device ML for preset suggestions
  ([VSCO](https://eng.vsco.co/on-device-ml)), not rendering speed.

## Top 5 for us

1. **Show detail drags in the loupe only.** While a detail slider moves, render the 1:1 region and
   redraw the fitted view on release (6). S effort, no match risk. The scene pass per drag frame
   falls from 0.8–1.6 s to about 35–80 ms.
2. **Thread the scene pass.** Halide `wasm_threads` with COOP/COEP (7). M effort, low risk. It is
   likely 4–8× faster for every detail change and settle, on both browsers.
3. **Settle in two steps.** Show the 800 px frame on release, then refine; pair this with
   low-resolution grids so regions never fall back (2). S, then M; no risk for the first step.
4. **Warm up before Edit.** Measure the 5 s open and the 7–10 s GPU warm-up. Then prefetch the
   original and pre-warm the engine and pipelines from the viewer (5, 8). S–M effort, no risk.
5. **Use Fotufilm's realtime schedule for drag frames only.** It uses tabulated curves and grain,
   and half-precision tables, with the exact schedule on settle (4). M effort, no risk to settled
   frames. Aimed at Firefox's 25 fps film drags.

Next after these: a server-made proxy for the first frame (1), and the scene pass on WebGPU (7).
