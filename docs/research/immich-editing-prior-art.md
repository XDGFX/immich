# Prior art: better editing in and around Immich

Research for [#2](https://github.com/XDGFX/immich/issues/2). Read on 2026-12-03. Stars and push dates
are from the GitHub API on that day. Terms follow `GLOSSARY.md`.

## Answer

Nobody has built a Lightroom-class editor into Immich itself. Upstream Immich edits crop, rotate and
mirror only, and its plugin system cannot host an editor. But two AGPL-3.0 projects from 2026 already
do raw develop around Immich, and both are close enough to start from:

- **[haavardnk/immich-edit](https://github.com/haavardnk/immich-edit)** is the most mature: a
  separate app with a Rust raw pipeline (WGSL shaders, run as WASM on WebGPU for the preview and
  natively on the server for export, from the same code), masks, lens corrections, presets and
  copy-to-many. Its edits live in its own SQLite database, not in Immich or next to originals.
- **[LorinMuehlebach/immich-raw](https://github.com/LorinMuehlebach/immich-raw)** is three weeks
  old and has one author, but it already sits inside Immich's pages, keeps its edit in Immich's
  asset metadata, runs entirely in the browser (LibRaw WASM, WebGL2), and **imports and exports
  Lightroom XMP, masks included**.

Neither fits the map as it stands. Neither writes a sidecar next to the original, neither replaces
Immich's own editor, and neither has a slot for Fotufilm, which is a spectral model with spatial
effects (halation, diffusion, grain), not a LUT. What they change is how much the map has to
invent: the develop controls, masks and lens corrections can be taken from immich-edit's pipeline
or immich-raw's packages instead of written from scratch, and immich-raw's XMP mapping is a ready
start on Lightroom import. See [What this changes for the map](#what-this-changes-for-the-map).

## Upstream Immich

### The editor today

- [#24155 "feat: image editing"](https://github.com/immich-app/immich/pull/24155) (merged
  2026-01-09, shipped in [v2.5.0](https://github.com/immich-app/immich/releases/tag/v2.5.0)) is the
  current editor: non-destructive crop, rotate (multiples of 90°) and mirror. Edits are rows in
  `asset_edit` (`assetId`, `action`, `parameters` jsonb, `sequence`;
  `server/src/schema/tables/asset-edit.table.ts`), with `AssetEditAction` = `crop | rotate | mirror`
  (`server/src/dtos/editing.dto.ts`), behind `GET/PUT/DELETE /assets/:id/edits`. The server
  regenerates thumbnails and an edited full-size image. Mobile joined in v3.0.0
  ([#25397](https://github.com/immich-app/immich/pull/25397)).
- [#33735](https://github.com/immich-app/immich/pull/33735) (merged 2026-11-28, not yet released)
  moves edit rendering from sharp to libvips called from the Rust core (`@immich/native-core`). The
  fork's server render will have to hook in there after the next minor rebase.
- Open and relevant: [#31040](https://github.com/immich-app/immich/pull/31040) adds a non-destructive
  `color` action (brightness, contrast); changes requested in October.
  [#28969](https://github.com/immich-app/immich/pull/28969) adds straighten.
  [#33810](https://github.com/immich-app/immich/pull/33810) (opened 2026-12-01, by a maintainer) adds
  HDR previews for camera raws. If #31040 lands it will touch the same enum and render path as the
  fork.

### Attempts that did not land

| PR | What | Outcome |
|---|---|---|
| [#3271](https://github.com/immich-app/immich/pull/3271), [#9575](https://github.com/immich-app/immich/pull/9575) | Web editor with CSS brightness/contrast filters | Closed 2024-07 for [#11074](https://github.com/immich-app/immich/pull/11074) (crop UI only) |
| [#11658](https://github.com/immich-app/immich/pull/11658) | Editor endpoints, planned an `adjust` action | Closed 2025-12 for #24155 |
| [#13174](https://github.com/immich-app/immich/pull/13174) | Mobile colour filters (old save-a-copy editor) | Merged 2024-10; superseded by the new editor |
| [#25519](https://github.com/immich-app/immich/pull/25519) | Colour filters on the new editor | Closed 2026-05, "will maybe revisit" |
| [#26954](https://github.com/immich-app/immich/pull/26954) | Mobile sliders and presets | Closed 2026-03 for #25397 |
| [#32465](https://github.com/immich-app/immich/pull/32465) | Render Lightroom XMP develop settings in previews | Auto-closed 2026-10 under the LLM-contribution policy |

No PR has attempted curves, LUTs or raw development.

### Requests and stated direction

- The tracking discussion for editor work is [#6592 "Round trip photo
  editing"](https://github.com/immich-app/immich/discussions/6592) (21 upvotes); a maintainer closed
  the sliders request [#28687](https://github.com/immich-app/immich/discussions/28687) into it
  (2026-05-29). Others: [#13415 Edit with external
  app](https://github.com/immich-app/immich/discussions/13415) (52),
  [#29014 Render raw using XMP develop settings](https://github.com/immich-app/immich/discussions/29014) (13,
  no maintainer reply).
- A maintainer in 2024: "An image editor is wanted, but fairly complicated - a few attempts at
  contributions in the past have failed"
  ([link](https://github.com/immich-app/immich/discussions/10883#discussioncomment-9969842)).
- [immich.app/roadmap](https://immich.app/roadmap) lists the basic editor (v2.5.0), the mobile
  editor (v3.0.0) and auto-stacked mobile edits (v3.3.0), all done. Nothing about adjustments is
  listed as coming. Upstream will not overtake the fork soon, but small colour actions may arrive.

### Plugins and workflows

Workflows and plugins ([#23621](https://github.com/immich-app/immich/pull/23621),
[#26727](https://github.com/immich-app/immich/pull/26727)) shipped as a preview in
[v3.0.0](https://github.com/immich-app/immich/releases/tag/v3.0.0). Plugins are WASM run by Extism
on the server (`server/src/repositories/plugin.repository.ts`), triggered by asset events, and can
filter assets and call a few host functions (albums, tags, allow-listed HTTP). They cannot read image
files, write derivatives or add web UI (the manifest's only UI field is a `uiHints` string).
**They cannot host an editor.** At most a workflow could trigger a re-render via webhook.

## Editors built around Immich

| Project | What it is | Licence, ★, last push | Use for the map |
|---|---|---|---|
| [haavardnk/immich-edit](https://github.com/haavardnk/immich-edit) | Separate raw editor app talking to Immich's API | AGPL-3.0, 38, 2026-12-03 (v0.8.5, 39 releases since May) | Pipeline donor |
| [LorinMuehlebach/immich-raw](https://github.com/LorinMuehlebach/immich-raw) | Browser raw editor injected into Immich's pages | AGPL-3.0, 0, 2026-12-03 (created 2026-11-11) | Packages and XMP donor |
| [Niptoc/immich](https://github.com/Niptoc/immich) | Real fork of v3.3.6 with sliders and filters in Immich's editor | AGPL-3.0, 0, 2026-11-10 | Example of where hooks go |
| [Construxz/immich-editor](https://github.com/Construxz/immich-editor) | Android editor (Flutter) | AGPL-3.0, 2, 2026-09-25 | None (phone editing is out of scope) |
| [pingpongshow/darkroom](https://github.com/pingpongshow/darkroom) | Native Mac culling and raw client | No licence | None |
| [jgorres/immich-for-darktable](https://github.com/jgorres/immich-for-darktable), [SebiErnst/immich-develop](https://github.com/SebiErnst/immich-develop), [bmachek/lrc-immich-plugin](https://github.com/bmachek/lrc-immich-plugin) (373★) | Round-trips to darktable, any editor, Lightroom Classic | GPL-3.0, MIT, GPL-3.0 | None; desktop round-trips |

### immich-edit

- **Shape:** SvelteKit front end and a Rust (axum, SQLite) backend, separate from Immich; signs in
  to Immich by API key, password or Immich OAuth (`contributing/architecture.md`,
  `crates/backend/src/immich/client.rs`).
- **Pipeline:** `crates/raw-pipeline`, wgpu with about 65 WGSL shaders plus a CPU fallback;
  `crates/web-render` builds it to WASM for a WebGPU preview, and the server runs it for export, so
  preview and export share code (`hosting/rendering.md`; CPU/GPU parity test in
  `src/ops/shader_parity.rs`). Raw decode with rawler. Scene-linear float working space (primaries
  appear to be linear sRGB, not confirmed); curves and LUTs applied display-encoded, LUT last. Fixed
  19-step order (`contributing/pipeline.md`).
- **Features:** white balance, exposure and tone, curves, HSL, colour grading, clarity, dehaze,
  vignette, grain, DCP profiles, `.cube` LUTs; brush, linear, radial, polygon, luminance and colour
  range masks, plus AI masks; crop, straighten, keystone; lensfun lens corrections; presets and
  paste to many (docs `reference/features.md`).
- **Edits:** JSON `EditManifest` (schema v5) in SQLite. No XMP round-trip ("✗ No" in the feature
  table). Export uploads a new asset, optionally stacked on, or replacing, the original.
- **Size and health:** about 134k lines of Rust, 49k Svelte, 147k TS (much of it tests), CI over
  Rust, GPU, WASM, web and e2e. One main author (1,203 of 1,223 commits).

### immich-raw

- **Shape:** a Svelte single-page app served at `/immich-raw/` beside Immich. nginx injects a script
  (`packages/inject/src/main.ts`) through its author's
  [immich-plugins](https://github.com/LorinMuehlebach/immich-plugins) kit that adds "Edit RAW", "Cull"
  and "Export" buttons to Immich's viewer; they open the editor's own page. Auth is Immich's session
  cookie via `@immich/sdk` 3.4.0.
- **Pipeline:** all in the browser. LibRaw 0.22.1 as WASM in workers, WebGL2 with half-float
  targets; scene-linear ProPhoto; preview and tiled full-resolution export share the pass chain
  (`packages/pipeline/src/renderer.ts`). The pass list is a fixed table with no plug-in point. Only
  Chromium is tested.
- **Features:** tone, white balance, curves, colour mixer and grading, DCP and `.cube`, linear,
  radial, brush, luminance, colour and AI masks, crop and Guided Upright, a TypeScript port of
  Lensfun (`packages/lens`), presets, copy by group, and **Lightroom XMP import and export, masks
  included** (`packages/xmp/src/{map,masks,export}.ts`). Its Fuji film looks are CC BY-NC-SA,
  downloaded at run time.
- **Edits:** JSON recipe under the asset-metadata key `raw-editor.recipe` in Immich
  (`packages/recipe/src/recipe.ts:31`). Save uploads a render stacked on the raw.
- **Size and health:** about 55k lines of TS, 14k Svelte; one author, history squashed into one
  commit, three releases. Treat as unproven.

### Niptoc/immich

Two commits on v3.3.6 adding light, colour, temperature and tint sliders and filters to Immich's
editor (`AdjustmentsTool.svelte`, `FiltersTool.svelte`) as a new `adjust` edit action, computed on
8-bit gamma-encoded sRGB in a 2D canvas and repeated on the server in `media.repository.ts`. Not a raw
pipeline, but a working example of extending `AssetEditAction` and the render path end to end.

## Embeddable raw editors

No browser build of darktable, RawTherapee or ART exists. The linuxserver
[docker-darktable](https://github.com/linuxserver/docker-darktable) image streams the desktop app,
which is remote desktop, not embedding.

| Project | What | Licence, ★, last push | Verdict |
|---|---|---|---|
| [darktable](https://github.com/darktable-org/darktable) `darktable-cli` | Headless render from an XMP | GPL-3.0, 13.6k, 2026-12-03 | Possible server render, but then darktable's XMP is the edit and the browser preview cannot match it |
| [RawTherapee](https://github.com/RawTherapee/RawTherapee) / [ART](https://github.com/artpixls/ART) CLIs | Headless render from `.pp3` / `.arp` | GPL-3.0, 4.3k / 538 | Same trade-off; algorithms worth reading |
| [CyberTimon/RapidRAW](https://github.com/CyberTimon/RapidRAW) | Desktop Lightroom alternative, wgpu, [WGSL shaders](https://github.com/CyberTimon/RapidRAW/tree/main/src-tauri/src/shaders), rawler, lensfun | AGPL-3.0, 11.4k, 2026-12-01 | Best-known shader source to borrow; no browser build |
| [theanam/35mm.photo](https://github.com/theanam/35mm.photo) | Browser raw editor: LibRaw WASM, 16-bit, GLSL, masks, Lensfun | MIT, 97, 2026-10-17 | Borrow ideas |
| [ssssota/libraw.wasm](https://github.com/ssssota/libraw.wasm), [ybouane/LibRaw-Wasm](https://github.com/ybouane/LibRaw-Wasm) | LibRaw as WASM | MIT / ISC wrappers, LibRaw LGPL-2.1 | Browser decoder if needed |
| [ybouane/flashraw](https://github.com/ybouane/flashraw) | Rust raw decoder with WASM and GPU demosaic | Apache-2.0, 135, 2026-11-26 | Young; watch |
| [dnglab/dnglab](https://github.com/dnglab/dnglab) (rawler) | Rust raw decoder | LGPL-2.1, 731, 2026-12-03 | Used by immich-edit and RapidRAW |
| [LensfunWASM](https://github.com/lexluthor0304/LensfunWASM) | lensfun as WASM | MIT wrapper, lensfun LGPL-3.0, database CC BY-SA 3.0 | Unproven (0★); immich-edit and immich-raw already solve this |
| [vkdt](https://github.com/hanatos/vkdt) | Vulkan GPU raw node graph | BSD-2-Clause, 647 | Ideas only |
| filerobot, tui.image-editor, miniPaint, glfx.js, photon | 8-bit canvas editors | MIT / Apache-2.0 | Ignore |

Other self-hosted photo apps offer nothing better: Ente's web editor is canvas sliders and presets
([ImageEditorOverlay.tsx](https://github.com/ente/ente/blob/main/web/packages/new/photos/components/ImageEditorOverlay.tsx));
Nextcloud [Memories](https://github.com/pulsejet/memories) pairs a WebGL preview with a libvips
render from one JSON edit list (worth noting as a pattern); PhotoPrism, Lychee, Piwigo and LibrePhotos
have no tonal editor.

## Fotufilm against these pipelines

[fotufilm-engine](https://github.com/DhaliwalX/fotufilm-engine) (Apache-2.0, profiles CC BY-SA 4.0,
234★) is Swift with Halide kernels; `tools/build-wasm.sh` builds an Emscripten WASM with a WebGPU
module (needing a patched Halide) and a SIMD fallback. It takes linear Rec.2020 float and models film
spectrally, with halation, diffusion and grain working across neighbouring pixels. So it cannot be
squeezed into either project's LUT slot without losing the spatial effects. It has to run as its own
stage, fed linear float from the develop stage and handing back display-referred output. immich-edit's
`Op` trait and staged pass order give the cleanest place for that; immich-raw would need its fixed
pass table edited. Ticket [#3](https://github.com/XDGFX/immich/issues/3) covers how the engine runs.

## What this changes for the map

- **Don't write the develop controls from scratch.** immich-edit's `raw-pipeline` crate already does
  develop, colour, masks (brushes and gradients), crop and lens corrections, in one fixed-order
  pipeline, with a WASM/WebGPU preview and a native export from the same code. That matches the map's
  "one pipeline in a fixed order", and its licence matches the fork's. The open question is whether
  to adopt it (and put Fotufilm in as a stage), take immich-raw's TS packages, or build a smaller
  pipeline of our own. That is a decision the map has not yet got a ticket for.
- **Lightroom import** ("Not yet specified") has a concrete starting point in immich-raw's
  `packages/xmp`, including masks. Feeds [#4](https://github.com/XDGFX/immich/issues/4).
- **Rendering** ([#7](https://github.com/XDGFX/immich/issues/7)): both projects show the
  browser-preview-plus-same-code-export split works. immich-edit renders export on the server;
  immich-raw renders it in the browser and uploads.
- **Edit storage** ([#8](https://github.com/XDGFX/immich/issues/8)): neither stores a sidecar next
  to the original, so the map's "edits survive outside Immich" stays its own work. immich-raw's
  asset-metadata key and Niptoc's extra `AssetEditAction` are the two ways seen of storing edits
  inside Immich.
- **Immich's editor** ([#6](https://github.com/XDGFX/immich/issues/6)): read it at v3.4.2 but note
  [#33735](https://github.com/immich-app/immich/pull/33735) (render moves to the Rust core) and open
  [#31040](https://github.com/immich-app/immich/pull/31040) (`color` action); both will collide with
  the fork on rebase.
- **Plugins:** not a route. The editor has to be fork code.
- **Out of scope stays out:** immich-edit and immich-raw both offer AI masks, AI denoise and
  culling services. Those remain future work under the map.
