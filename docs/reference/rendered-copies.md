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
- **Written** under `<original>.edit.jpg.<uuid>.tmp` (a name no photo app reads and no scan imports),
  given its metadata, then renamed over the copy. Temporaries an interrupted write left are deleted
  with the next copy, and when the original moves or is deleted.
- **Only the fork's own file.** A file of the copy's name without the `CreatorTool` marker is never
  replaced, deleted or moved; no copy is written for that original and the status popover says why
  (`copy-not-ours`).

## When it is written

- Every save of an edit, by the editor or by sync (`FotufilmService.saveSynced`), records
  `fotufilm_original.lastSavedAt`.
- A cron (every minute, microservices worker) queues `FotufilmRenderedCopyWrite` for each original
  whose last save has no copy yet and has **settled**: no editor seen for `SETTLE_IDLE_MS` (5
  minutes) since the save, or `SETTLE_MAX_MS` (60 minutes) since the save whatever the editor does.
- **Editor presence** is a heartbeat, `PUT /fotufilm/assets/:id/editor-presence` with the editor's
  session id, every `EDITOR_HEARTBEAT_MS` (30 seconds) while the darkroom is open. The timings live in
  `packages/edit-model/src/presence.ts`, shared by the server and the editor. The session is the same along the
  filmstrip, and a heartbeat refreshes every original that session has had open, so moving to the
  next photo does not settle the last one.
- The job records which save it wrote (`copySavedAt`). Just before the rename it checks that the save
  and the current edit are still the ones it rendered; if a revert or a newer save landed meanwhile,
  the temporary is dropped and the newer save keeps its own copy due.
- A copy rendered with Camera default because the camera profile was unavailable is kept and flagged
  (`copyProfileFallback`, in the status popover); re-rendering waits for a save or a job.
- **Revert** (saving Camera original) deletes the copy at once. Making another edit current is a
  save: its copy replaces the old one once it settles.
- **Re-renders** happen only on a save or the hand-started job (ADR 0002). Reading a sidecar changed
  by another app does not write a copy.

## When it is not

- **Too large:** immich-render refuses originals over 30 megapixels (`original-too-large`). The
  refusal is kept in `fotufilm_original.copyFailure`, shown in the darkroom's status popover, and not
  tried again until the next save. Any other final refusal, and a failure to encode or write (sharp,
  exiftool, the disk: `write-failed`), is kept the same way. An unreachable, starting or busy container
  leaves the copy due for the next check, `RENDERED_COPY_ATTEMPTS` (5) times, then it waits for the next
  save.
- **Lightroom edits** get a copy only once saved in the editor, or through the hand-started job.

## The hand-started job

`POST /fotufilm/rendered-copies` with a `folder` (its subfolders too), `takenAfter`/`takenBefore`
(Immich's `fileCreatedAt`), or both. It queues `FotufilmRenderedCopyQueueAll`, which queues a write
for each of the caller's images in scope. Each writes the current edit's copy; an original with no
edit of ours gets its first Lightroom edit, imported on the server as the editor would open it
(with the as-shot white from immich-render when the import needs it), rendered but not saved. A
Lightroom edit that cannot be read (the folder or the original's XMP) fails that original and keeps
any copy it has (`lightroom-unreadable`); only a Lightroom edit that is really absent leaves an unedited
original without a copy. There is no bulk render at first start. The **Folders** page offers "Write
rendered copies" for the folder being viewed, after a confirmation. Its writes run at a lower BullMQ
priority than anything a save queues (`RENDERED_COPY_JOB_PRIORITY`).

## Following the original

- **Delete:** when Immich deletes an original from disk, its sidecars, its copy and any stale
  temporary are deleted with it (`AssetService.handleAssetDeletion`); the photos share keeps them in
  its `#recycle/`.
- **Move:** when the storage template moves an original, its followers move after it
  (`StorageTemplateService.moveAsset`, `moveFollowers`): the sidecar Immich tracks (its row follows),
  keeping its form (`X.xmp` stays stem-named), the editor's sidecar and the copy. A follower never
  moves over a file already at its destination. One that cannot move stays where it was, and the
  status popover lists it (`followFailure`). Nothing follows if the original itself did not move.
- **Raw+JPEG pairs:** Immich gives a camera JPEG `X.JPG` the raw's stem sidecar `X.xmp` when it has
  no `X.JPG.xmp`. A stem sidecar never goes with an original while another original of that stem is
  still in the folder, on delete or on move. An external library is never moved by Immich; a file moved
  outside Immich is a new asset to it, and its old sidecar and copy stay where they were.

## Libraries

Migration `1796520000001-ExcludeFotufilmRenderedCopies` adds `**/*.edit.jpg` to every library's
exclusion patterns, and new libraries get it by default. Immich matches patterns without regard to
case.
