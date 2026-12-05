# Rendered copies

How the current edit reaches other apps as a file beside its original (GLOSSARY.md, ADR 0002). The
rules and names are in `server/src/services/fotufilm-files.ts`; the writer is
`server/src/services/fotufilm-copy.service.ts`.

## The file

- **Name:** the original's name with its extension, then `.edit.jpg`: `P1000123.RW2.edit.jpg`. A raw
  and its camera JPEG can each have one.
- **Pixels:** immich-render's 16-bit Display P3 PNG of the current edit, at its full size, which is
  the cropped edit's (never upscaled). Encoded by sharp as an SDR JPEG at quality 92 with 4:4:4
  chroma, the Display P3 ICC profile embedded.
- **Metadata:** exiftool copies the original's EXIF and IPTC (`MetadataRepository.writeRenderedCopyTags`).
  The original's XMP is never copied, so no `crs:` or `ff:` reaches the copy. Orientation is 1 (the
  render is upright), `ExifImageWidth`/`Height` are the copy's, EXIF `ColorSpace` is Uncalibrated
  (the profile says P3), the embedded thumbnail is left out, Immich's rating is written as
  `XMP-xmp:Rating`, and `XMP-xmp:CreatorTool` marks the file as a rendered copy.
- **Written** under `<original>.<uuid>.edit.jpg`, given its metadata, then renamed over the copy.
  Both names end in `.edit.jpg`, so a library scan never imports either.

## When it is written

- Every save of an edit, by the editor or by sync (`FotufilmService.saveSynced`), records
  `fotufilm_original.lastSavedAt`.
- A cron (every minute, microservices worker) queues `FotufilmRenderedCopyWrite` for each original
  whose last save has no copy yet and has **settled**: no editor seen for `SETTLE_IDLE_MS` (5
  minutes) since the save, or `SETTLE_MAX_MS` (60 minutes) since the save whatever the editor does.
- **Editor presence** is a heartbeat, `PUT /fotufilm/assets/:id/editor-presence` with the editor's
  session id, every 30 seconds while the darkroom is open. The session is the same along the
  filmstrip, and a heartbeat refreshes every original that session has had open, so moving to the
  next photo does not settle the last one.
- The job records which save it wrote (`copySavedAt`); a save made while it renders stays due.
- **Revert** (saving Camera original) deletes the copy at once. Making another edit current is a
  save: its copy replaces the old one once it settles.
- **Re-renders** happen only on a save or the hand-started job (ADR 0002). Reading a sidecar changed
  by another app does not write a copy.

## When it is not

- **Too large:** immich-render refuses originals over 30 megapixels (`original-too-large`). The
  refusal is kept in `fotufilm_original.copyFailure`, shown in the darkroom's status popover, and not
  tried again until the next save. Any other final refusal is kept the same way; an unreachable
  container leaves the copy due for the next check.
- **Lightroom edits** get a copy only once saved in the editor, or through the hand-started job.

## The hand-started job

`POST /fotufilm/rendered-copies` with a `folder` (its subfolders too), `takenAfter`/`takenBefore`
(Immich's `fileCreatedAt`), or both. It queues `FotufilmRenderedCopyQueueAll`, which queues a write
for each of the caller's images in scope. Each writes the current edit's copy; an original with no
edit of ours gets its first Lightroom edit, imported on the server as the editor would open it
(with the as-shot white from immich-render when the import needs it), rendered but not saved. There
is no bulk render at first start and no button yet: call the endpoint with an API key.

## Following the original

- **Delete:** when Immich deletes an original from disk, its sidecar and copy are deleted with it
  (`AssetService.handleAssetDeletion`); the photos share keeps all three in its `#recycle/`.
- **Move:** when the storage template moves an original, the sidecar it tracks keeps its form
  (`X.xmp` stays stem-named) and the editor's sidecar and the copy follow
  (`StorageTemplateService.moveAsset`). An external library is never moved by Immich; a file moved
  outside Immich is a new asset to it, and its old sidecar and copy stay where they were.

## Libraries

Migration `1796520000001-ExcludeFotufilmRenderedCopies` adds `**/*.edit.jpg` to every library's
exclusion patterns, and new libraries get it by default. Immich matches patterns without regard to
case.
