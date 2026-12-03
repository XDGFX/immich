# Which sidecar formats other editors can read

Research for [#5](https://github.com/XDGFX/immich/issues/5). Read on 2026-12-03. Builds on
[`edit-sidecars.md`](edit-sidecars.md), which covers each editor's own format, naming and
rename behaviour; this note does not repeat it. Terms follow `GLOSSARY.md`.

## Answer

- **There is no intercompatible edit format.** The only develop settings any other app reads from a
  sidecar are Adobe's `crs:` fields, and outside Adobe only darktable reads them, approximately and
  for a subset. Capture One, ON1 and Luminar translate Lightroom edits only from the `.lrcat`
  catalogue. RawTherapee, ART, DxO, Affinity, digiKam, Apple Photos and Immich read none.
- **So the best reach is Adobe's own `NAME.xmp`.** For raws, put the edit in a namespace of our own
  inside the existing `NAME.xmp`, next to the untouched `crs:` block. Every app that reads that file
  for ratings, keywords and dates keeps working, and the edit travels with the file.
- **Our namespace survives every rewriter we could test.** exiftool (Immich's writer) keeps it and
  keeps `crs:` value for value (tested below). Exiv2 (darktable, digiKam) keeps foreign
  namespaces. darktable never writes `NAME.xmp`. **Lightroom Classic, Camera Raw and Bridge are
  unknown**: nothing published says, and it needs one hands-on test.
- **A raw+JPEG pair must not share the edit.** Adobe's sidecar names the raw it belongs to
  (`photoshop:SidecarForExtension`). The JPEG's edit belongs in `NAME.jpg.xmp`, which Immich already
  prefers over `NAME.xmp`.
- **Immich v3.4.2 reads sidecars only for dates, GPS, rating, description and tags, and ignores
  `crs:`.** Its writes go through exiftool into the sidecar it already found, so our fields survive.
  It does not notice a sidecar changed outside Immich until the original changes or a sidecar job is
  run.

## Who reads `crs:` and how much

| App | Reads `crs:` develop settings? | How much | Own edit storage |
|---|---|---|---|
| Camera Raw, Bridge, Lightroom Classic | Yes | All | `NAME.xmp` for proprietary raws; embedded in DNG, JPEG, TIFF; Classic also its catalogue, and from 15.0 an `.acr` for heavy edits |
| darktable | Yes, from `NAME.xmp`, when the image is opened in the darkroom | Crop, angle, orientation; `Exposure2012`, `Blacks2012`; post-crop vignette; `Clarity2012`; tone curve and parametric sliders; HSL (8 colours); split toning; grain; spot removal. No white balance, Contrast, Highlights, Shadows, Whites, Texture, Dehaze, sharpening, noise reduction or local masks | `NAME.ext.xmp` + library database |
| Capture One | Only from `.lrcat` | Orientation, rotation, crop, white balance, exposure, contrast, saturation | Catalogue or session `.cos` |
| ON1 Photo RAW | Only from `.lrcat`, fitted by machine learning rather than copied | Most panels, graduated and radial filters, brushes (no range masks); not Transform or Calibration | `.on1` |
| Luminar Neo | Only from `.lrcat` (needs Lightroom Classic 15.0+) | "Many basic edits", unlisted; no masks or profiles | Catalogue |
| DxO PhotoLab | No (metadata only; the "no" comes from DxO's forum) | Rating, keywords, IPTC, GPS | `.dop` + database |
| RawTherapee, ART | No: neither source mentions `camera-raw-settings` | None | `.pp3`, `.arp` |
| Affinity Photo 2 | No documentation; forum says metadata only | None known | `.afphoto` |
| digiKam | No documentation of applying it | Metadata only | `NAME.ext.xmp` (or `NAME.xmp` with "compatible with commercial programs") + database |
| Apple Photos | No documentation; forums say sidecars are ignored on import | None known | Photos library |
| Immich v3.4.2 | No (no `crs` anywhere in `server/src`) | None | Its own editor's edits live in the database (`asset-edit.repository.ts`), not a sidecar |

Sources: [darktable `lightroom.c`](https://github.com/darktable-org/darktable/blob/master/src/develop/lightroom.c),
[darktable manual](https://docs.darktable.org/usermanual/stable/en/overview/sidecar-files/sidecar-import/),
[Capture One importer](https://support.captureone.com/hc/en-us/articles/360006595157),
[ON1 migration FAQ](https://on1help.zendesk.com/hc/en-us/articles/360018410051),
[Luminar migration](https://support.skylum.com/about-luminar-neo/luminar-neo-with-other-software/luminar-neo-with-adobe-lightroom-classic/lightroom-classic-catalog-migration),
[DxO user guide](https://userguides.dxo.com/en/photolab/menus-preferences-and-functions) and
[DxO forum](https://forum.dxo.com/t/does-dxo-pl-read-use-adobe-sidecar-xmp-files/6199),
[RawTherapee](https://github.com/RawTherapee/RawTherapee) and [ART](https://github.com/artpixls/ART)
source (searched), [Affinity forum](https://forum.affinity.serif.com/index.php?%2Ftopic%2F210870-unable-to-load-xmp-sidecar-edits-in-affinity-photo-2%2F=),
[digiKam metadata settings](https://docs.digikam.org/en/setup_application/metadata_settings.html),
[Apple forum](https://discussions.apple.com/thread/252607726). Adobe's help pages returned 403;
the Adobe row rests on `edit-sidecars.md` and search extracts.

Open-source renderers of `crs:` exist but are young:
[LightCraft](https://github.com/storytold/lightcraft) (Rust, Apache-2.0) maps most Basic-panel keys,
tone curve, HSL, crop and `MaskGroupBasedCorrections`; fidelity is untested.
[mini-film](https://github.com/alfanick/mini-film) applies only `crs:RGBTable` profiles.

**What this means for the editor.** Writing our edit as `crs:` would make it readable by Adobe and
partly by darktable, but `crs:` cannot express Fotufilm's film model, and writing it would overwrite
the Lightroom edit in the same file. Keep `crs:` read-only and put the edit in our own namespace.
An approximate `crs:` mirror (crop, orientation, exposure) is possible later but is a separate
decision.

## What Cal's library holds

Read-only survey of `/mnt/tjuta/Photos` on kata, excluding `#recycle`:

- 3,416 XMP sidecars, all named `NAME.xmp`. None named `NAME.ext.xmp`; no `.acr`, `.pp3`, `.arp`,
  `.dop`, `.on1`, `.cos` or `CaptureOne/` folders.
- All written by Lightroom (6.1.1 to Classic 13.0) or Camera Raw. Every one declares `crs:`, but only
  1,141 carry develop settings (`crs:HasSettings`); the other 2,275 hold metadata (keywords, dates).
  110 have a crop, 37 have local adjustments (gradient, brush, radial or mask groups), 25 use a
  Look.
- Camera profiles in use include film emulations by name (317 `Kodak Gold 100 - N`, 15
  `Fuji Astia 100F - N`, 10 `TRI-X⁺¹ - N`). The name is all the sidecar holds; the profile itself is
  not portable.
- `photoshop:SidecarForExtension` names the owner: 3,273 `NEF`, 118 `CR2`, 24 `RW2`.
- 204 JPEG, TIFF or DNG originals have `crs:` settings embedded in the file instead.
- 6 sidecars are shared by two originals: five `DSC_000x.NEF` + `.jpg` pairs (2015-02-17/18) and
  one `DSC_0027.NEF` + `.MOV` (2016-07-06). Each says `SidecarForExtension="NEF"`.

## A custom namespace next to `crs:`

The XMP spec asks processors to keep unknown properties by default but does not require it
([Part 1 §6.1](https://github.com/adobe/XMP-Toolkit-SDK/blob/main/docs/XMPSpecificationPart1.pdf)).
What each rewriter does:

| Rewriter | Keeps our namespace? | Evidence |
|---|---|---|
| exiftool (Immich) | Yes, with `crs:` unchanged | Tested below. It reserialises (one `rdf:Description` per namespace, sorted, elements not attributes), so byte order is not kept |
| exiftool `-tagsfromfile … -all:all` | No: drops tags it has no definition for | Tested; `-xmp` instead of `-all:all` keeps them. Immich does not use this |
| Exiv2 (darktable, digiKam) | Yes | `XmpParser::decode` registers unknown namespaces it meets ([xmp.cpp](https://github.com/Exiv2/exiv2/blob/main/src/xmp.cpp)) |
| darktable | Never writes `NAME.xmp`; keeps foreign keys in its own `NAME.ext.xmp` | [manual](https://docs.darktable.org/usermanual/stable/en/overview/sidecar-files/sidecar-import/), [exif.cc](https://github.com/darktable-org/darktable/blob/master/src/common/exif.cc) |
| digiKam | Probably yes (Exiv2); one bug left a corrupt sidecar on an unknown prefix | [bug 503885](https://bugs.kde.org/show_bug.cgi?id=503885) |
| Lightroom Classic, Camera Raw, Bridge | **Unknown** | No Adobe source or staff statement found. The Lightroom SDK keeps plug-in metadata in the catalogue, not XMP (user reports only) |

exiftool reads an unknown namespace without configuration (as group `XMP-ff`), but writing one
from the command line needs a user-defined tag config
([XMP tags](https://exiftool.org/TagNames/XMP.html)). Our editor would write the block itself or
ship such a config.

**How to write it so it survives:**

- A stable absolute URI and a prefix nobody else uses. Tools match by URI.
- Its own `rdf:Description rdf:about=""`. Simple properties, `rdf:Seq` and `parseType="Resource"`
  structs all survived exiftool.
- No reliance on comments, attribute form, order or whitespace; rewriters normalise them.
- A schema version, and a digest of the `crs:` values the edit started from, so the editor can tell
  when Lightroom changed the file afterwards.

**The test that settles Lightroom:** add the block to a copy of a real sidecar, then in Lightroom
Classic change a develop setting with "Automatically write changes into XMP" on, run Save Metadata
to File, Read Metadata from File and save again, and add an AI mask (which may create an `.acr`).
In Bridge, Edit in Camera Raw and change a rating. After each step,
`exiftool -G1 -a -XMP-ff:all NAME.xmp`. Cal is the only one with Lightroom.

## How Immich v3.4.2 reads and writes sidecars

All in `server/src/services/metadata.service.ts` unless noted.

- **Finding one** (`handleSidecarCheck`, `getSidecarCandidates`): the sidecar already recorded,
  then `NAME.ext.xmp`, then `NAME.xmp`; first readable wins and is stored as the asset's
  `Sidecar` file. For the six shared pairs, both originals get the same `NAME.xmp`.
- **Reading** (`getExifTags`): exiftool reads the original and the sidecar, and sidecar tags win
  (`{ ...mediaTags, ...videoTags, ...sidecarTags }`). Dates come from the sidecar if it has one, and
  its duration is ignored. Immich uses rating, description, dates, GPS, tags (`TagsList`, else
  `HierarchicalSubject`) and so on; nothing reads `crs:`. So the `.jpg` and `.MOV` in a shared pair
  take the NEF's rating, keywords and dates.
- **Writing** (`handleSidecarWrite`): runs when a rating, description, date, location or tag
  changes in Immich (`asset.service.ts`, `tag.service.ts`, `duplicate.service.ts`). It writes only
  the changed, locked properties, to the recorded sidecar, or creates `NAME.ext.xmp` if there is none.
  `metadata.repository.ts` calls exiftool with `-overwrite_original` and MWG on, assigning with
  `^=` so empty values are written. In a shared pair, rating the JPEG writes into the NEF's sidecar.
- **Noticing outside changes**: a library scan re-reads an asset only when the original's mtime
  changes (`library.service.ts`), and the watcher only watches image and video extensions, not
  `.xmp`. A sidecar changed by Lightroom or our editor is not re-read until the original changes,
  or a "Sidecar" job or "Refresh metadata" is run. Our editor should queue the asset's metadata
  extraction itself after writing.

**Test.** A copy of a real Lightroom Classic 13 sidecar (`2024/06/20/P1566480.xmp`, 225 `crs:`
values including a crop and masks) had an `ff:` block added (simple values and a struct). Then the
exact write Immich makes, with exiftool 13.55 (Immich pins `exiftool-vendored` ^39):

```
exiftool -use MWG -api largefilesupport=1 -overwrite_original '-Rating^=3' '-TagsList^=Film' \
  '-Description^=Test' '-ImageDescription^=Test' '-DateTimeOriginal^=2024:06:20 10:00:00+10:00' \
  '-GPSLatitude^=-33.9' '-GPSLongitude^=151.2' test.xmp
```

All 225 `crs:` values and all `ff:` values were identical afterwards. The only changes were the
written fields, `photoshop:DateCreated` (MWG writes it with the date) and the toolkit string. The
file's mtime changes, so Lightroom will flag "Metadata was changed externally"; that is the
existing risk 2 in `edit-sidecars.md`, and Immich already causes it today.

## Raw+JPEG pairs

- Adobe's rule: a proprietary raw gets `NAME.xmp`; JPEG, TIFF and DNG carry XMP inside the file. So
  `NAME.xmp` belongs to the raw, and Adobe says so in `photoshop:SidecarForExtension`.
- Our editor cannot write inside a JPEG (the original is never changed), so a JPEG's edit needs its
  own file. `NAME.jpg.xmp` is the natural choice: darktable and digiKam use that name; Immich looks
  for it before `NAME.xmp`, so once it exists Immich's next sidecar check moves the JPEG off the
  shared file and stops writing its rating into the NEF's sidecar.
- Rule that covers the library: write to `NAME.xmp` when the original is a raw and the sidecar's
  `SidecarForExtension` matches it, or no sidecar exists; otherwise write `NAME.ext.xmp`. New
  sidecars for raws then follow Cal's existing convention; everything else cannot collide.
- A new `NAME.jpg.xmp` starts without the shared file's keywords and rating, which Immich then reads
  from it instead. The editor should copy those across when it first creates the file.
- darktable treats `NAME.jpg.xmp` as its own sidecar and keeps our keys. Lightroom ignores it.

## Capture One and darktable naming, in brief

Already covered in `edit-sidecars.md`: darktable writes `NAME.ext.xmp` (`NAME_01.ext.xmp` for
duplicates) in its own `darktable:` namespace and reads Adobe's `NAME.xmp` without writing it.
Capture One keeps adjustments in its catalogue or in a session's
`CaptureOne/Settings<version>/NAME.ext.cos`, and writes only metadata to XMP. Neither format is
read by any other app, so neither is a target for our edit.

## Open points

- Whether Lightroom Classic, Camera Raw and Bridge keep a foreign namespace on rewrite (test above).
- Whether Lightroom Classic 15's `.acr` takes masks out of the `.xmp` (Adobe's page was not
  reachable). Cal's library has no `.acr` files yet.
- digiKam and Apple Photos rows rest on absence of documentation and forum posts.
