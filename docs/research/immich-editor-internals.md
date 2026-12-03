# How Immich's editor works, from page to stored edit to rendered preview

Research for [#6](https://github.com/XDGFX/immich/issues/6). Read on 2026-12-03 from this repo at
v3.4.2 (`main`), with `upstream/main` at `64b585f2c` (2026-12-03) for what has changed since. Paths
are relative to the repo root; line numbers are v3.4.2. Terms follow `GLOSSARY.md`.

## Answer

- **Web editor.** `AssetViewer.svelte` swaps `PhotoViewer` for `CropArea` and shows `EditorPanel`
  in the side panel. `EditManager` holds a list of tools, each with a manager implementing
  `EditToolManager`. Only the transform tool (crop, rotate, mirror) exists, and its ID is hardcoded
  in two places. The preview is a plain `<img>` of the unedited preview JPEG with CSS transforms; no
  canvas, no pixel work in the browser.
- **Stored edit.** `asset_edit` rows (`action`, `parameters` jsonb, `sequence`), replaced wholesale
  by `PUT /assets/:id/edits`. `action` is a closed enum of `crop | rotate | mirror`, checked by zod
  only. Triggers keep `asset.isEdited` and an audit table for sync deletes.
- **Rendering.** One job, `AssetEditThumbnailGeneration` on the `editor` queue, re-decodes the
  original with sharp (libvips) and writes edited thumbnail, preview and fullsize files as extra
  `asset_file` rows (`isEdited = true`). The original is never touched. Upstream has since replaced
  sharp with its own Rust/libvips module (unreleased; will arrive in the next minor).
- **Who sees what.** Web, phone app, downloads and shared links all ask for, or are forced to, the
  edited files; "Download original" is the only way back, for the owner.
- **Phone app.** Syncs `asset_edit` rows into its own database and has its own crop/rotate/mirror
  editor that calls the same API. An action it does not know makes it throw while parsing a sync
  batch, and remote sync stays stuck at that event. **New edit types must not go into
  `asset_edit`** as it stands.
- **Conflict surface.** The editor files themselves are quiet upstream (≈11 commits each in six
  months, mostly refactors). The busy files around them are the OpenAPI spec, `enum.ts`,
  `AssetViewer.svelte` and the media service and repository, the last two just rewritten.

## Web editor

**Opening.** The "Edit" action (`mdiTune`, shortcut `e`) is in `web/src/lib/services/asset.service.ts:332-346`:
owner only, images only, not live photos, panoramas, `.insp`, `.gif` or `.svg`. It calls
`assetViewerManager.openEditor()` (`web/src/lib/managers/asset-viewer-manager.svelte.ts:189`).

**Components.**

- `AssetViewer.svelte:447-448` picks `viewerKind = 'CropArea'` when the editor is open and the
  selected tool is `EditToolType.Transform`; otherwise it falls back to `PhotoViewer`, which loads
  the *edited* image. It renders `<CropArea>` (580-581) and `<EditorPanel>` (642), and hides the
  navigation arrows and stack while editing.
- `editor/EditorPanel.svelte` fetches the saved edits on mount and calls
  `editManager.activateTool(EditToolType.Transform, …)` (24-27, hardcoded). It renders the header
  (close, Save), `<editManager.selectedTool.component/>` (74-76) and "Reset all changes". There is
  no tool switcher, though each tool carries an `icon`. Enter saves; Escape closes without the
  discard prompt.
- `editor/transform-tool/CropArea.svelte` shows the unedited preview
  (`getAssetMediaUrl({…, edited: false, size: Preview})`, 22-24). Rotation is CSS `rotate` on the
  wrapper, mirroring `scaleX/Y(-1)` on the `<img>`, the crop frame is DOM.

**`EditManager`** (`web/src/lib/managers/edit/edit-manager.svelte.ts`):

- `EditToolManager` interface (14-21): `onActivate(asset, edits)`, `onDeactivate()`,
  `resetAllChanges()`, and reactive `hasChanges`, `canReset`, `edits`.
- `enum EditToolType { Transform }` (23-25), `EditTool { type, icon, component, manager }`, and the
  `tools` array (35-42).
- Every tool receives the full saved list on activation and picks out its own actions (85-100).
- Save collects `tools.flatMap(t => t.manager.edits)` (117), so **the array order is the pipeline
  order**, then calls `editAsset` (full replace) or `removeAssetEdits` when empty (132-139).
- Before the request it subscribes to websocket `AssetEditReadyV2` for that asset, with a 10 s
  timeout (130). On arrival it emits `AssetEditsApplied`, the asset cache drops that asset, and
  closing the editor re-fetches the asset; the new `thumbhash` changes the `c` cache key, so the
  viewer loads the new edited file. No undo.

**`TransformManager`** (`transform-manager.svelte.ts`) keeps rotation, mirror flags and a crop
region in display pixels. `getEdits()` (105-159) emits crop (scaled to original pixels, only if it
differs from the full frame by > 2 px), then mirror, then rotate. On load it folds saved
rotate/mirror actions into one rotation plus flags with an affine matrix (`web/src/lib/utils/editor.ts`).

**Adding a tool** (e.g. develop sliders) means: a value in `EditToolType` and an entry in `tools`
(placed where it belongs in the pipeline); a new manager file implementing `EditToolManager`; a new
panel component; a tool switcher in `EditorPanel.svelte`; a `viewerKind` branch in
`AssetViewer.svelte` for a live preview (the existing preview path cannot show colour work); and
whatever the server needs to accept and render it.

## Stored edit and API

**`asset_edit`** (`server/src/schema/tables/asset-edit.table.ts:18-55`): `id`, `assetId` (FK,
cascade), `action` varchar, `parameters` jsonb, `sequence` int, `updatedAt`, `updateId`. Unique
`(assetId, sequence)` (migration `1769105700133-AddAssetEditSequence`). No database check on
`action` or `parameters`.

**Triggers** (`asset-edit.table.ts:19-32`, `server/src/schema/functions.ts:340-382`):

- insert → `asset.isEdited = true`;
- delete (top-level only, `pg_trigger_depth() = 0`) → `isEdited = false` once no rows remain, and a
  row in `asset_edit_audit (editId, assetId, deletedAt)` for sync
  (migration `1771873813973-AssetEditSync`).
- `asset.isEdited` flips also bump the asset's `updateId`, so the asset re-syncs.

**Validation** (`server/src/dtos/editing.dto.ts`): `action` is `z.enum(['crop','rotate','mirror'])`
(4-8), so anything else is a 400. Parameters: crop `{x, y, width, height}` ints; rotate
`{angle: 0|90|180|270}`; mirror `{axis: 'horizontal'|'vertical'}`, matched to the action by
`superRefine` (57-95). At least one edit, no duplicate actions except the two mirror axes
(100-118). The service adds: images only, no live photos, panoramas, GIF or SVG, crop first and
inside the asset's bounds (`server/src/services/asset.service.ts:552-597`).

**API** (`server/src/controllers/asset.controller.ts:226-261`):

| Endpoint | Does |
|---|---|
| `GET /assets/:id/edits` | edits ordered by `sequence` |
| `PUT /assets/:id/edits` `{edits: [...]}` | delete all, insert all with `sequence` = index, in one transaction (`asset-edit.repository.ts:14-28`); queue the render job |
| `DELETE /assets/:id/edits` | `replaceAll(id, [])`; queue the render job |

Because PUT replaces everything, every save produces audit rows for all old edits and new IDs for
all current ones.

## Rendering

**When.** `JobName.AssetEditThumbnailGeneration` on `QueueName.Editor`
(`server/src/services/media.service.ts:155-189`) runs after every PUT or DELETE, for edited assets
in "regenerate thumbnails", and the ordinary `AssetGenerateThumbnails` job also calls
`generateEditedThumbnails` (218-224). On completion `job.service.ts:130-160` sends
`AssetEditReadyV2` to the owner with the updated asset and its edits.

**How** (sharp, which wraps libvips):

1. Decode the original at full resolution (`useEdits` forces fullsize, 259-264), applying EXIF
   orientation (`server/src/repositories/media.repository.ts:200-208`). Crop coordinates are
   therefore in display orientation.
2. Crop with `sharp.extract`.
3. Compose all rotate/mirror edits, in sequence order, into one 2×2 matrix and apply it with
   `sharp.affine` (`media.repository.ts:158-179`, `server/src/utils/transform.ts:32-63`).
4. Resize in linear light and encode (219-227).

**What is stored.** Edited thumbnail, preview and fullsize, each a separate `asset_file` row with
`isEdited = true` (unique on `(assetId, type, isEdited)`), at
`thumbs/<owner>/…/<assetId>_<type>_edited.<fmt>` (`server/src/cores/storage.core.ts:124-130`), in the
formats and sizes set in the image settings. `syncFiles` (784-832) swaps rows and queues deletion of
old files. The new thumbhash overwrites `asset.thumbhash`; `asset.width/height` become the edited
output size (crop size, swapped for 90°/270°), and metadata re-extraction leaves them alone for
edited assets (`metadata.service.ts:381-383`). EXIF stays as the original's. Removing all edits
deletes the edited files and recomputes the thumbhash from the original.

**Faces and OCR** stay in original coordinates. A crop hides any box less than 50 % inside it
(`server/src/utils/editor.ts:34-107`); boxes are mapped into edited space when read.

**Videos** cannot be edited. **RAW** can, but with `image.extractEmbedded` on and an embedded JPEG
present, the code appears to skip the edited fullsize and crop the embedded preview's pixel space
(read from code, not tested).

**Upstream since v3.4.2.** `78db80b2a` "use libvips directly for HDR previews" (2026-11-28) drops
sharp from the server. `media.repository.ts` now calls `@immich/native-core` (Rust, in `native/`):
`decodeImage()` gives a `Bitmap`, and `bitmap.save(output, encode, transform)` applies a
`Transform` of `{crop, steps: rotate/mirror, size, fit}` in native code. `bitmap.pixels(transform)`
returns RGBA, but there is no way to build a `Bitmap` from raw pixels, so a JS-side render step
would have to re-encode and re-decode, or extend the Rust crate. Not in a release yet (latest tag
v3.4.2), so the next rebase brings it.

## Who sees the edited version

The server serves `asset_file` rows ordered by `isEdited` (`server/src/repositories/asset.repository.ts:1193-1203`)
according to `?edited`, which defaults to `false`; but `isEditedOnly = !!auth.sharedLink || edited`
(`server/src/dtos/auth.dto.ts:26`).

| Consumer | Gets |
|---|---|
| Web timeline and viewer | edited: `getAssetMediaUrl` defaults to `edited = true` (`web/src/lib/utils.ts:234-238`). Bucket aspect ratio and thumbhash come from the `asset` row, already edited |
| Web download | "Download" edited; "Download original" (owner, edited assets only) original (`web/src/lib/services/asset.service.ts:199-206, 426-469`). Edited download = edited fullsize file, original base name, fullsize format's extension |
| Zip and album downloads | edited always; the web posts `edited = true`, no toggle (`server/src/services/download.service.ts:93-117`) |
| Shared links | edited always, for thumbnails, viewer and downloads; the original is unreachable |
| Phone app | edited: URL builder defaults `edited = true` (`mobile/lib/utils/image_url_builder.dart:5-15`); edited assets never use the local file for display or sharing (`image_provider.dart:224-227`, `asset_media.repository.dart`) |

## Phone app

- **Editing.** The app has its own editor (`mobile/lib/presentation/pages/edit/`), for owned remote
  images on servers with `syncAssetEditsV1`. It loads edits from its local database, dropping any
  it does not recognise (`remote_asset.repository.dart:229-231`), shows the unedited image, and saves
  with the same full-replace `PUT` (`edit.page.dart:33-62`). **Saving from the phone would delete any
  other edit rows**, because it only sends what it understood.
- **Sync.** The sync stream requests `AssetEditsV1`: `AssetEditV1` upserts and
  `AssetEditDeleteV1` (from the audit table) deletes rows in the app's `asset_edit_entity` table
  (`mobile/lib/data/db/main/table/asset/edit.dart`; `sync_stream.repository.dart:436-490`). The
  `AssetEditReadyV2` websocket event replaces the asset's edits and asset row directly
  (`sync_stream.service.dart:448-506`). Asset sync carries `isEdited`, edited width/height and
  thumbhash, but no edited-file info; the checksum is the original's.
- **Unknown action.** `SyncAssetEditV1.action` references the `AssetEditAction` enum in the spec.
  The generated Dart enum decoder returns `null` for an unknown value and the model does
  `AssetEditAction.fromJson(...)!`, so parsing throws. `_parseLines`
  (`sync_api.repository.dart:124-137`) parses a whole batch (up to 5,000 events) with no per-line
  catch, so the batch is lost and not acknowledged, and every later sync fails at the same event:
  remote sync is stuck. The app does not crash; background sync reports an error. The local enum's
  `other` value is never produced, and the OpenAPI patches
  (`open-api/patch/asset_edit_action_item_*.dart.patch`) only loosen `parameters` to a map. (The
  generated client is not checked in; this reading is from the stock dart template plus
  `open-api/bin/generate-dart-sdk.sh`.)

## Upstream churn

Commits on `upstream/main` touching each path. Six months = since 2026-06-03 (1,639 commits in
all); since v3.4.2 = the 15 days after 2026-11-18.

| Path | 6 months | Since v3.4.2 |
|---|---:|---:|
| `open-api/immich-openapi-specs.json` | 104 | 18 |
| `server/src/enum.ts` | 42 | 10 |
| `web/src/lib/components/asset-viewer/AssetViewer.svelte` | 34 | 13 |
| `server/src/repositories/media.repository.ts` | 23 | 6 |
| `server/src/repositories/asset.repository.ts` | 20 | 6 |
| `server/src/services/media.service.ts` | 19 | 8 |
| `web/src/lib/utils.ts` | 17 | 7 |
| `mobile/.../sync_stream.repository.dart` | 17 | 2 |
| `server/src/utils/media.ts` | 16 | 5 |
| `server/src/services/sync.service.ts` | 16 | 4 |
| `web/.../asset-viewer/PhotoViewer.svelte` | 15 | 6 |
| `server/src/services/asset.service.ts` | 15 | 2 |
| `server/src/services/asset-media.service.ts` | 14 | 3 |
| `web/.../asset-viewer/AssetViewerNavBar.svelte` | 13 | 4 |
| `server/src/dtos/sync.dto.ts` | 12 | 5 |
| `web/.../asset-viewer/editor/` | 11 | 5 |
| `web/src/lib/managers/edit/` | 11 | 4 |
| `mobile/lib/presentation/pages/edit/` | 10 | 0 |
| `server/src/dtos/editing.dto.ts` | 5 | 4 |
| `server/src/controllers/asset.controller.ts` | 5 | 1 |
| `asset-edit.table.ts`, `asset-edit.repository.ts`, `server/src/utils/editor.ts` | 3 | 1 |

The editor's own files change through broad refactors (SvelteKit 3, import ordering, zod DTOs,
TanStack queries in `c670a053d`), not feature work. The heavy conflicts would come from the media
pipeline (just rewritten), `AssetViewer.svelte`, `enum.ts` and the OpenAPI spec (regenerated on
every API change, so any fork endpoint means regenerating it, not merging it).

## Seams for a replacement editor

Ordered from least to most conflict.

1. **Store new edits in a table of the fork's own**, not as new `asset_edit` actions. New actions
   would stall the phone app's sync (above), be wiped by a save from the phone's editor, and need
   changes to the closed enum in `editing.dto.ts`, `enum.ts` and the spec. A separate table with
   its own module (controller, service, repository, migration) sits in new files. Crop, rotate and
   mirror can stay in `asset_edit` so the phone keeps understanding them, as long as the fork's
   pipeline order allows it (lens corrections that move pixels must run before a crop drawn in
   original coordinates; see below). Two catches: `asset.isEdited` is set and cleared only by the
   `asset_edit` triggers, and the delete trigger clears it when no `asset_edit` rows remain; and the
   new table's endpoints still have to go into the OpenAPI spec for the web SDK.
2. **Web tools as new files plugged into `EditManager`.** New managers under
   `web/src/lib/managers/edit/` and panels under `web/.../asset-viewer/editor/`; small edits to the
   `tools` array, `EditorPanel.svelte` (tool switcher, drop the hardcoded tool) and one `viewerKind`
   branch in `AssetViewer.svelte` for a live preview component. `EditManager.applyEdits` is the one
   place that would need to call the fork's own endpoint as well as (or instead of) `editAsset`.
3. **Render step at the edit job, not inside sharp/native-core.** Hook
   `handleAssetEditThumbnailGeneration` / `generateEditedThumbnails` in `media.service.ts` (or queue
   a fork job from the same place, on the `editor` queue): render a full-size result with the engine,
   then make thumbnail and preview from it, and write `asset_file` rows with `isEdited = true` so
   every consumer above picks them up unchanged. Keep the engine call in its own file and touch
   `media.service.ts` in as few lines as possible; it changes about every three weeks and was just
   rewritten. With native-core there is no in-process way to hand pixels back, so expect either an
   intermediate encode (e.g. 16-bit TIFF) passed to `decodeImage(Buffer)` or a small Rust addition.
   The same step is the natural place to write the map's rendered copies next to originals.
4. **Websocket and refresh** need nothing new if the fork's job finishes by triggering
   `AssetEditReadyV2` (or the same `JobName` completion in `job.service.ts`); the web viewer already
   reloads on the new thumbhash.

Rebase onto the release that carries native-core before building the render step, so it is built
against the pipeline that will stay.
