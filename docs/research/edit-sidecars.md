# How other editors keep edits outside the app

Research for [#4](https://github.com/XDGFX/fotufilm-android/issues/4). Read on 2026-12-01. Terms follow
`GLOSSARY.md`: original, sidecar, edit, library folder.

## Answer

None of the editors examined puts its edit in a shared, cross-app format. Each writes its own
settings, either in its own file format (RawTherapee `.pp3`, ART `.arp`, Capture One `.cos`) or in
its own XMP namespace (Lightroom `crs:`, darktable `darktable:`). XMP is a container, not a common
language: no app reads another's edit except darktable, which approximates a subset of Lightroom's.

Naming splits into two camps. Adobe replaces the extension (`IMG_0001.xmp`), so a raw and a JPEG with
the same base name collide. darktable, RawTherapee, ART and Capture One append to the full filename
(`IMG_0001.CR3.xmp`, `IMG_0001.CR3.pp3`), which never collides.

Every app keeps the sidecar attached when the rename or move happens inside the app. None of them
copes when it happens outside (Finder, Explorer, another app). The photo goes missing, or the
sidecar is orphaned.

For Fotufilm, the evidence favours a **file of its own, named by appending to the original's full
filename** and holding the existing `{"version": 1, "edit": {...}}` JSON plus the original's content
digest. Writing a custom namespace into Lightroom's `IMG_0001.xmp` is allowed by the XMP spec, but
nobody has shown that Lightroom honours it, and it would collide on raw+JPEG pairs. See
[Options for Fotufilm](#options-for-fotufilm).

## How each editor stores an edit

### Lightroom Classic and Camera Raw (XMP, `crs:` namespace)

- Proprietary raws get a sidecar, because "XMP isn't written into the original files … to avoid file
  corruption". JPEG, TIFF, PSD and DNG have the XMP written **into the file itself**.
  [Adobe: metadata basics](https://helpx.adobe.com/lightroom-classic/help/metadata-basics-actions.html)
- Settings live in the Camera Raw namespace `http://ns.adobe.com/camera-raw-settings/1.0/`
  (prefix `crs`). [ExifTool XMP tags](https://exiftool.org/TagNames/XMP.html)
- The catalogue is the master copy. XMP is written only when "Automatically write changes into XMP"
  is on, or on Metadata > Save Metadata to File. Since 13.0, Develop edits are written when the user
  leaves the photo or module, not on every change.
  [Adobe: metadata basics](https://helpx.adobe.com/lightroom-classic/help/metadata-basics-actions.html)
- Lightroom Classic 15.0 (October 2025) adds an `.acr` sidecar next to the `.xmp` for "heavy edits",
  and says Lightroom "maintains the lifecycle of all sidecars when it's used to move/rename/delete
  the image". [Adobe: XMP and ACR files](https://helpx.adobe.com/lightroom-classic/desktop/organize-photos-in-lightroom-classic/create-xmp-acr-files.html)
- Outside changes are detected and flagged ("Metadata was changed externally"). On a conflict the
  user chooses Import Settings from Disk or Overwrite Settings.
  [Adobe: advanced metadata actions](https://helpx.adobe.com/lightroom-classic/help/advanced-metadata-actions.html)

### darktable (XMP, `darktable:` namespace)

- Sidecar `IMG_0001.CR3.xmp`. Each duplicate (virtual copy) has its own: `IMG_0001_01.CR3.xmp`,
  `_02`, and so on. [darktable manual: sidecar files](https://docs.darktable.org/usermanual/development/en/overview/sidecar-files/sidecar/),
  [image.c](https://github.com/darktable-org/darktable/blob/master/src/common/image.c#L942)
- Namespace `http://darktable.sf.net/`. It stores the history stack (`Xmp.darktable.history`, each
  module's params as hex, or zlib + base64 with a `gz` prefix when large), `history_end`,
  `iop_order_list`, masks and `xmp_version`. It also writes `dc:subject` and
  `lr:hierarchicalSubject`.
  [exif.cc](https://github.com/darktable-org/darktable/blob/master/src/common/exif.cc#L3972-L4030)
- Preference "create XMP files": never, on import (default) or after edit.
  [darktable manual: storage](https://docs.darktable.org/usermanual/development/en/preferences-settings/storage/)
- The library database wins. Outside edits to the XMP are ignored and overwritten unless "look for
  updated XMP files on startup" (off by default) is on. That setting asks, file by file, which side
  to keep. [storage](https://docs.darktable.org/usermanual/development/en/preferences-settings/storage/),
  [crawler.c](https://github.com/darktable-org/darktable/blob/master/src/control/crawler.c)
- **It keeps foreign namespaces.** `dt_exif_xmp_write` decodes the existing sidecar, removes only
  darktable's own keys, adds its data back and re-encodes, so `crs:` and other namespaces survive.
  [exif.cc](https://github.com/darktable-org/darktable/blob/master/src/common/exif.cc#L6933)
- On import it reads Lightroom's `IMG_0001.xmp` for tags, ratings, labels and GPS. In the darkroom
  it approximates some `crs:` develop settings: crop, exposure, tone curve, HSL, grain and a few
  more. [darktable manual: Lightroom import](https://docs.darktable.org/usermanual/development/en/overview/sidecar-files/sidecar-import/),
  [lightroom.c](https://github.com/darktable-org/darktable/blob/master/src/develop/lightroom.c)

### RawTherapee (`.pp3`) and ART (`.arp`)

- `IMG_0001.CR3.pp3` next to the image (the default), in the cache, or both.
  [RawPedia: sidecar files (archived)](https://web.archive.org/web/2025/https://rawpedia.rawtherapee.com/Sidecar_Files_-_Processing_Profiles),
  [options.cc](https://github.com/Beep6581/RawTherapee/blob/dev/rtgui/options.cc#L447-L449)
- The format is a GLib KeyFile (INI-style `[Section]` and `Key=Value`) with a `[Version]` section
  holding `AppVersion` and `Version`.
  [procparams.cc](https://github.com/Beep6581/RawTherapee/blob/dev/rtengine/procparams.cc#L3003-L3004)
- The cache copy is named `IMG_0001.CR3.<md5>.pp3`, where the md5 covers the path and file size, so
  an outside rename orphans it.
  [cachemanager.cc](https://github.com/Beep6581/RawTherapee/blob/dev/rtgui/cachemanager.cc#L303-L347)
- Optional XMP sync (off by default) covers metadata such as ratings only. Processing parameters
  never go into XMP, and RawTherapee reads neither `crs:` nor darktable data.
  [settings.h](https://github.com/Beep6581/RawTherapee/blob/dev/rtengine/settings.h#L123),
  [metadata.cc](https://github.com/Beep6581/RawTherapee/blob/dev/rtengine/metadata.cc#L485-L519)
- ART (a RawTherapee fork) uses `IMG_0001.CR3.arp`. It can also carry the whole profile in XMP as
  `Xmp.ART.arp`. [ART options.cc](https://github.com/artpixls/ART/blob/master/src/gui/options.cc#L61),
  [ART procparams.cc](https://github.com/artpixls/ART/blob/master/src/engine/procparams.cc#L4130-L4140)

### Capture One (`.cos`, sessions only)

- In a session, each image folder gets `CaptureOne/Settings<version>/IMG_0001.CR3.cos` holding all
  adjustments, plus `.comask` files. `CaptureOne/Cache/` holds rebuildable previews. A catalogue
  keeps adjustments in its database instead.
  [Capture One: session sidecar files](https://support.captureone.com/hc/en-us/articles/360002862137-Session-sidecar-files-explained-What-s-inside-the-CaptureOne-folder),
  [`.cos` naming (forum)](https://support.captureone.com/hc/en-us/community/posts/360012393718-Using-another-s-NEF-cos-files-to-process-image)
- The folder name changes with the version (Settings120, Settings166), so the layout itself carries
  a version. [forum](https://support.captureone.com/hc/en-us/community/posts/27692218610205-Mac-Settings166-subfolders-get-created-and-include-cos-file-during-export-in-Capture-One-16-6)
- XMP sidecars carry **metadata only** (ratings, colour tags, keywords), never adjustments. The sync
  setting is None, Load or Full Sync.
  [Capture One: XMP sidecars](https://support.captureone.com/hc/en-us/articles/360002544898-Metadata-in-XMP-sidecar-files),
  [forum](https://support.captureone.com/hc/en-us/community/posts/360011850197-Will-Capture-One-xmp-side-car-files-clobber-existing-ones-from-other-product)
- support.captureone.com refused direct fetches. These points come from search extracts of the
  official pages and from moderator forum posts.

### Snapseed and Google Photos (edit kept inside the image)

- Snapseed's Save keeps "the non-destructive edit stack on the original image", and Save a copy does
  the same on a duplicate JPEG. Export flattens. Other apps such as Lightroom cannot read the stack.
  [Snapseed help](https://support.google.com/snapseed/answer/6155519?hl=en). The help page documents
  this for iOS. Its Android section mentions only Export, and no source says where the stack is
  stored.
- Google Photos on Android: Save overwrites the original but stays revertible. Save as copy cannot
  be undone. [Google Photos help](https://support.google.com/photos/answer/6128850?hl=en&co=GENIE.Platform%3DAndroid)
- Both change the original file, which Fotufilm's glossary rules out.

## Naming when a raw and a JPEG share a base name

| App | Raw `IMG_0001.CR3` | JPEG `IMG_0001.JPG` | Collides? |
|---|---|---|---|
| Lightroom / Camera Raw | `IMG_0001.xmp` | embedded in the JPEG | Only if Fotufilm or another app also writes `IMG_0001.xmp` for the JPEG |
| XMP spec, Part 3 §1.1 | "same name … but with an .xmp extension" | same | Yes, for any app that writes sidecars for both |
| darktable | `IMG_0001.CR3.xmp` | `IMG_0001.JPG.xmp` | No |
| RawTherapee / ART | `IMG_0001.CR3.pp3` / `.arp` | `IMG_0001.JPG.pp3` / `.arp` | No |
| Capture One | `CaptureOne/Settings*/IMG_0001.CR3.cos` | `…/IMG_0001.JPG.cos` | No |

- The XMP spec defines a sidecar by extension replacement and says nothing about two originals
  sharing a base name. It also advises copying `xmpMM:DocumentID` and `xmpMM:InstanceID` into the
  file the XMP describes, so a sidecar's match can be checked.
  [XMP spec Part 3](https://github.com/adobe/XMP-Toolkit-SDK/blob/main/docs/XMPSpecificationPart3.pdf)
- Lightroom avoids the clash by embedding in JPEGs. Its "Treat JPEG files next to raw files as
  separate photos" preference decides whether the JPEG is imported at all
  ([forum, secondary](https://community.adobe.com/questions-675/treat-jpeg-files-next-to-raw-files-as-separate-photos-not-working-937146)).
  Users report collisions when a third app writes `IMG_0001.xmp` for the JPEG
  ([forum](https://community.adobe.com/t5/camera-raw-ideas/p-add-a-camera-raw-option-to-prevent-writing-back-into-input-files/idc-p/12243612)),
  and case mismatches (`.XMP` and `.xmp`) on case-sensitive volumes
  ([forum](https://community.adobe.com/t5/lightroom-classic-discussions/xmp-files-and-photomechanic/m-p/10461632/highlight/true)).
- Appending to the full filename is the convention that never collides. Pixel and other phones often
  shoot raw+JPEG pairs (`PXL_….dng` and `PXL_….jpg`), so this applies directly.

## Sharing an XMP file with Lightroom

**What the spec allows.** XMP Part 1 §6.1: a processor "should by default preserve all
unanticipated XMP when modifying a resource". Note 6 says this is a recommendation, not a
requirement. A Fotufilm namespace (for example `xmlns:fotufilm="https://…/ns/1.0/"`) holding the
edit is valid XMP.
[XMP spec Part 1](https://github.com/adobe/XMP-Toolkit-SDK/blob/main/docs/XMPSpecificationPart1.pdf)

**What is known.**
- darktable keeps foreign namespaces when it rewrites, as shown in its source (above).
- Adobe publishes nothing on whether Lightroom keeps a third-party namespace when it rewrites
  `IMG_0001.xmp`. One forum report has Save Metadata to File overwriting a field changed outside
  Lightroom
  ([forum](https://community.adobe.com/t5/lightroom-classic-bugs/p-quot-save-metadata-to-file-quot-overwrites-exif-tag-subsectimeoriginal/idi-p/14821262)).
  That concerns a standard field, not an unknown namespace, so it does not settle the question. Only
  a test settles it: put a custom namespace in a sidecar, save from Lightroom, and diff the file.

**Clobbering risks if Fotufilm shares `IMG_0001.xmp`.**
1. Lightroom rewrites the file and drops Fotufilm's namespace. Unverified; see above.
2. Fotufilm's write changes the file's timestamp. Lightroom then flags "Metadata was changed
   externally", and the user may answer Overwrite Settings, which writes from the catalogue. The
   flag itself is documented; whether the rewrite keeps Fotufilm's block is the unverified point in
   risk 1.
3. Fotufilm's own write must re-serialise Adobe's `crs:` block byte-faithfully, or it damages
   Lightroom's edit. That means a real XMP parser and writer on Android, as darktable uses Exiv2.
4. The raw+JPEG collision above, if Fotufilm also wants a sidecar for the JPEG.
5. darktable writes `IMG_0001.CR3.xmp`, not `IMG_0001.xmp`. Sharing darktable's file is safe from
   darktable's side, because it keeps foreign namespaces. But darktable overwrites the file from its
   database, so it would be safe only if Fotufilm also keeps darktable's keys.

**Reading other apps' edits** is a separate question. Only darktable does it, approximately, and
only for a subset of `crs:`. Lightroom's settings would not map onto Fotufilm's film model in a
meaningful way, except perhaps crop and rotation.

## Rename and move

| App | Inside the app | Outside the app |
|---|---|---|
| Lightroom Classic | Moves or renames `.xmp` and `.acr` with the image | "Photo is missing"; relink with Find Missing Folder ([Adobe](https://helpx.adobe.com/lightroom-classic/help/locate-missing-photos.html)) |
| darktable | `dt_image_move`/`dt_image_rename` carry each `.xmp` and `.dtdata` ([image.c](https://github.com/darktable-org/darktable/blob/master/src/common/image.c#L2691-L2800)) | Database path goes stale; the image shows as missing. Not documented explicitly |
| RawTherapee | Renames `.pp3` and cache entries; moves `.pp3` on copy and move ([filecatalog.cc](https://github.com/Beep6581/RawTherapee/blob/dev/rtgui/filecatalog.cc)) | Sidecar left behind under the old name; cache keyed by path is orphaned |
| Capture One | Renames `.cos`; moves through the Library tool keep adjustments | Edits appear lost ([forum](https://support.captureone.com/hc/en-us/community/posts/360012293158-Renaming-issue)) |

Every app relies on the name match. XMP's own identity fields (`xmpMM:DocumentID`, which stays the
same, and `InstanceID`, which changes on each save) exist to re-link a sidecar to its file, but none
of these apps uses them to re-link a renamed file.
[XMP spec Part 1 §8.6](https://github.com/adobe/XMP-Toolkit-SDK/blob/main/docs/XMPSpecificationPart1.pdf)

## Where Fotufilm stands today

- An edit is already serialised as `{"version": 1, "edit": {...}}` JSON, the same text that Save
  Edits writes (`flutter/lib/model/saved_edits.dart`, `editText`/`editFileText`), checked by
  `parseEdit` on the way back in.
- Kept edits are stored in the app's settings under the engine's **content digest** of the
  original, "so a renamed or moved copy keeps it" (`flutter/lib/model/kept_edits.dart`). That is
  more robust to outside renames than any of the apps above.

## Android constraints

- Through MediaStore, the Images collection accepts only `image/*`. Other MIME types can be
  inserted only under `Download/` and `Documents/`. An app therefore cannot create `.xmp` or `.json`
  files in `DCIM/` without the Storage Access Framework or `MANAGE_EXTERNAL_STORAGE`.
  [MediaProvider.java](https://android.googlesource.com/platform/packages/providers/MediaProvider/+/refs/heads/main/src/com/android/providers/media/MediaProvider.java)
  (search "allowedPrimary"),
  [Android: media](https://developer.android.com/training/data-storage/shared/media)
- A library folder granted with `ACTION_OPEN_DOCUMENT_TREE` can be `DCIM/` and allows writing
  sidecars. A persisted grant is lost if the folder is moved or deleted.
  [Android: documents and files](https://developer.android.com/training/data-storage/shared/documents-files)
- `DocumentsContract.renameDocument` may return a new document ID, so URIs must be refreshed after a
  rename. [DocumentsContract](https://developer.android.com/reference/android/provider/DocumentsContract#renameDocument(android.content.ContentResolver,%20android.net.Uri,%20java.lang.String))
- No callback reports another app's rename. MediaStore `_ID` usually survives a rename within shared
  storage (`updateDatabaseForFuseRename`). `MediaStore.getGeneration()` and `GENERATION_MODIFIED`
  allow incremental rescans.
  [MediaColumns](https://developer.android.com/reference/android/provider/MediaStore.MediaColumns#GENERATION_MODIFIED)

## Options for Fotufilm

| | A. Own file, appended name | B. Own namespace in Adobe's `IMG_0001.xmp` | C. Own namespace in `IMG_0001.CR3.xmp` |
|---|---|---|---|
| Example | `IMG_0001.CR3.fotufilm` (JSON) | `fotufilm:` block beside `crs:` | `fotufilm:` beside `darktable:` |
| Raw+JPEG collision | None | Yes, for JPEGs | None |
| Clobbering risk | None | Unverified for Lightroom; Fotufilm must keep `crs:` intact | darktable keeps it; Fotufilm must keep darktable's keys |
| Needs an XMP library | No | Yes | Yes |
| Reuses today's format | Yes (`editFileText`) | No (re-encode into RDF) | No |
| Seen by other apps | Ignored | Read (and maybe rewritten) by Lightroom and Bridge | Read by darktable |

Option A is what RawTherapee, ART and Capture One do, and what darktable does in effect, since it
owns its file name. It would also carry the content digest and original filename, so a sidecar
orphaned by an outside rename can be re-matched by digest when the folder is rescanned. The exact
extension (`.fotufilm`, `.fotufilm.json`, alongside the existing `.fotufilmlook`) is a naming
decision left open here.

## Open points

- Whether Lightroom Classic keeps an unknown namespace in a sidecar it rewrites. Needs a hands-on
  test; nothing published settles it.
- Where Snapseed on Android stores its edit stack, if it keeps one at all.
- Capture One facts come from search extracts and moderator posts, because the support site blocks
  fetching.
