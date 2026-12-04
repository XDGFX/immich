# Where profiled lens corrections come from

Research for [#23](https://github.com/XDGFX/immich/issues/23). Read on 2026-12-04. The question:
where should profiled lens corrections (distortion, vignetting, lateral chromatic aberration) get
their data for the lenses in Cal's library? The candidates are Lensfun, Adobe's lens profiles
(`.lcp`, as Lightroom applies them), and the correction data that some raws carry themselves.

Sources are pinned:

- Lensfun at [`698cc51`](https://github.com/lensfun/lensfun/tree/698cc51ba21a6a5e8c1bee8179b7ce4a5c900364) (written **LF** below)
- ExifTool at [`7326db1`](https://github.com/exiftool/exiftool/tree/7326db194efdfa620d16994b3e33e536850490dc) (**ET**)
- darktable at [`8623a79`](https://github.com/darktable-org/darktable/tree/8623a7995881c8dcb23602f60dcfc8da71d15ab8) (**DT**)
- LibRaw at [`1ff8b4c`](https://github.com/LibRaw/LibRaw/tree/1ff8b4c4d8c3f752971b8304cc17ed0b532a276e)
- RawTherapee at [`ed85e66`](https://github.com/RawTherapee/RawTherapee/tree/ed85e6628fdc7a7ef305cb8c32c7075f70111abf) (**RT**)
- Fotufilm from Cal's local `fotufilm-android` clone at `5574830`

The files on Cal's Mac and on tjuta were read directly.

## Answer

Each kind of original takes its data from one place. None of them needs Lensfun.

| Originals | Lenses | Data from | Why |
|---|---|---|---|
| NEF and CR2 with a Lightroom edit (600 sidecars with a profile) | Nikon 18-55, 55-200, 50mm f/1.8D; Canon EF-S 18-55 IS II | **The Adobe LCP the sidecar names**, read from Cal's own Camera Raw install | `crs:LensProfileDigest` is the MD5 of the LCP file. All 7 digests in Cal's sidecars match files on Cal's Mac, so these imports can be exact. |
| NEF and CR2 with no edit yet | Same lenses | **Adobe LCP**, matched the way Lightroom matches | Adobe has a profile for every one of these lenses on Cal's Mac. Lensfun lacks vignetting for several of them. |
| Panasonic GH5 RW2 (2,172 in the library, plus 4,810 in the waiting takeout) | Lumix G Vario 12-60mm f/3.5-5.6, 45-150mm f/4-5.6 | **The raw's own `DistortionInfo`**, always applied | Adobe ships no LCP for Panasonic's own lenses. Lightroom applies the camera's correction instead, and the RW2s Cal has carry it. |
| Pixel DNGs | Phone lenses | **The DNG's own opcodes** (WarpRectilinear and the GainMaps) | Already covered by engine fixes 2 and 3 in `raw-and-jpeg-input-processing.md`. |
| Any future lens that none of these cover | — | Lensfun, imported by hand through Fotufilm's existing importer | It is only a fallback. Nothing in the library today needs it. |

- **Licensing doesn't decide this, for a private fork that is never distributed.**
  - Lensfun's data is CC BY-SA 3.0. Its conditions apply only when the data is shared, so using
    it privately costs nothing.
  - No Adobe text grants or withholds rights in the LCP files. They carry no licence or copyright
    line, and the Camera Raw EULA was not read. Treat them the way #16 treats Adobe's DCPs: copy
    them once from Cal's own install into the private `profiles/` folder on tjuta, never commit
    them, never bake them into an image.
  - The RW2's own numbers are Cal's own file's metadata.
- **The import maps onto Lightroom's own fields** (ADR 0003). The profile is named by its
  filename and digest, and three Amount sliders (0–200, 100 = as profiled) scale its distortion,
  vignetting and CA. A manual distortion slider and manual vignetting follow.
- **Fotufilm's renderer can already draw all three models.** It flattens every correction into a
  per-channel radius table and a gain (`LensCorrection.swift`, `LensCorrectionStack`). The LCP's
  even polynomial in r is the same shape as `PlaneWarp`. The RW2's odd polynomial runs the other
  way, but it can be inverted numerically when the table is built. What is missing is two parsers
  (LCP and RW2) and three Amount sliders where Fotufilm has one.

## Which lenses Cal uses

Two read-only scans on kata, 2026-12-04:

- every `*.xmp` under `/mnt/tjuta/Photos` (outside `#recycle`), 3,416 sidecars, 1,141 with
  develop settings;
- `exiftool -T -Model -LensType -ext rw2 -r` over the same tree.

The waiting Google Photos takeout was not scanned. Its 4,810 RW2s are assumed to come from the
same GH5 and its two lenses, but nobody has checked.

| Camera | Lens (`aux:Lens` or Panasonic `LensType`) | Developed sidecars | Profile Lightroom recorded |
|---|---|---|---|
| Nikon D3200 | 18.0-55.0 mm f/3.5-5.6 | 748 | 389 **55-200 VR II** (sic), 78 18-55 ED II, 281 none |
| Nikon D3200 | 55.0-200.0 mm f/4.0-5.6 | 145 | 50 55-200 VR II, 95 none |
| Nikon D3200 | 0.0 mm (no lens data) | 140 | 8 AF 50mm f/1.8D, 132 none |
| Canon EOS 1100D | EF-S18-55mm f/3.5-5.6 IS II | 76 | 68 EF-S 18-55 IS, 7 EF-S 18-55 IS STM, 1 none |
| Nikon D40 | 55-200 / no lens data | 15 | none |
| Panasonic DC-GH5 | Lumix G Vario 12-60 f/3.5-5.6 | 16 | 15 none, 1 Leica APO-Summicron-M 50 (sic) |
| Panasonic DC-GH5, all RW2 | Lumix G Vario 12-60 / 45-150 | — | 1,812 / 360 files |

Lens-related `crs:` values across the 1,141 developed sidecars:

- `LensProfileEnable`: 1 in 599 sidecars, 0 in 542.
- `LensProfileSetup`: `LensDefaults` in 599, `Custom` in 525.
- `LensProfileDistortionScale`: 100 in 582; otherwise 49 (8), 89 (5), 0 (5) and 200 (1).
- `LensProfileVignettingScale`: 100 in 588, 90 in 13.
- `LensProfileChromaticAberrationScale`: always 100.
- `AutoLateralCA` is on in 3 sidecars. `LensManualDistortionAmount` is non-zero in 1 (+31).
  `DefringePurpleAmount` is non-zero in 1. `VignetteAmount` is never set.
- `LensProfileIsEmbedded` appears once, set to False.

Two surprises:

- **389 photos taken with the 18-55 carry the 55-200 VR II profile.** It was probably synced or
  set by a preset across a shoot. A faithful import reproduces whatever Lightroom drew. It is not
  yet known whether Lightroom renders the recorded profile or re-matches on load (see open
  questions).
- **The Canon's 18-55 IS II was matched to the "IS" profile.** Camera Raw now ships an IS II
  profile (`Canon EOS 50D (Canon EF-S 18-55mm f3.5-5.6 IS II) - RAW.lcp` is on Cal's Mac), but
  the sidecars record the older match.

### The recorded profiles exist on Cal's Mac, byte for byte

Camera Raw keeps its LCPs in `/Library/Application Support/Adobe/CameraRaw/LensProfiles/1.0/<Maker>/`.
There are 3,164 of them on Cal's Mac, with Lightroom Classic installed. The MD5 of each file
recorded in the sidecars equals the sidecar's `crs:LensProfileDigest`:

| `crs:LensProfileFilename` | Sidecars | Digest = file MD5 |
|---|---|---|
| `NIKON D300 (Nikon AF-S DX NIKKOR 55-200mm f4-5.6G ED VR II) - RAW.lcp` | 439 | `25BFFA42…` ✓ |
| `NIKON D90 (Nikon AF-S DX Zoom-NIKKOR 18-55mm f3.5-5.6G ED II) - RAW.lcp` | 78 | `B7ABDF63…` ✓ |
| `Canon EOS 50D (Canon EF-S 18-55mm f3.5-5.6 IS).lcp` | 63 | `C0E0899F…` ✓ |
| `NIKON D3X (Nikon FX 50mm f1.8 D).lcp` | 8 | `A2BDB83E…` ✓ |
| `Canon EOS 50D (Canon EF-S 18-55mm f3.5-5.6 IS STM) - RAW.lcp` | 7 | `1BA6E276…` ✓ |
| `Canon EOS 50D (Canon EF-S 18-55mm f3.5-5.6 IS) - RAW.lcp` | 5 | `3A30E0E9…` ✓ |
| `Leica Camera AG (Leica APO-SUMMICRON-M 50 mm f2 ASPH.) - RAW.lcp` | 1 | `B43F1A1B…` ✓ |

So the digest is a plain MD5 of the LCP's bytes. That makes it a safe key for finding the exact
file a sidecar used, even if Adobe later ships a revised profile under the same name. An LCP
holds no licence or copyright text. A grep across all 3,164 files finds one stray mention, in a
Pentax profile.

## Source by source

### Adobe lens profiles (LCP)

The model is Adobe's own, published as "Adobe Camera Model" (Chen et al., Technical Report
v1.0, January 2010,
[PDF](http://download.macromedia.com/pub/labs/lensprofile_creator/lensprofile_creator_cameramodel.pdf),
the URL Lensfun cites at [lensfun.h.in L570](https://github.com/lensfun/lensfun/blob/698cc51ba21a6a5e8c1bee8179b7ce4a5c900364/include/lensfun/lensfun.h.in#L570)).
The report says it "is intended for developers who wish to implement Adobe Camera Model in their
products" (p. 1). It grants no licence and holds no copyright wording.

- **File.** An LCP is XMP: `photoshop:CameraProfiles` / `rdf:Seq`, with one `rdf:li` per
  measurement (focal length × aperture × focus distance). Each `li` names `Make`, `Model`,
  `LensPrettyName`, `CameraRawProfile` (raw or JPEG), `SensorFormatFactor`, and so on. Cal's
  55-200 file holds 163 of them over 6 focal lengths.
- **Distortion** (`PerspectiveModel`). Coordinates are centred on `ImageXCenter/YCenter` and
  divided by the focal length in pixels (`FocalLengthX/Y`, stored as a fraction of the longer
  image side):
  - `xd = (1 + k1·r² + k2·r⁴ + k3·r⁶)·x + 2(k4·y + k5·x)·x + k5·r²`, and likewise for y;
  - `k1`–`k3` are `RadialDistortParam1–3`; `k4` and `k5` are the optional `TangentialDistortParam1–2`;
  - there is a separate `FisheyeModel`.
  - The radial part is an even polynomial in r, which is the form of Fotufilm's `PlaneWarp`
    (`EvenPolynomial`, k0–k3). Only the radius scale changes. The tangential terms cannot be drawn
    by a radius table; none of the profiles Cal uses was checked for them, but the 55-200 file
    has none.
- **Lateral CA.** `ChromaticGreenModel` is a full distortion model. `ChromaticRedGreenModel` and
  `ChromaticBlueGreenModel` are applied on top of green's result, each with a `ScaleFactor`. That
  maps onto `PlaneWarp`'s per-channel polynomials.
- **Vignetting** (`VignetteModel`). Loss `L = 1 + α1·r² + α2·r⁴ + α3·r⁶`, the same for all
  channels. That is Fotufilm's `Vignetting.radial` transmission form.
- **RawTherapee's implementation is the one to port.**
  - Parser and maths: [RT lcp.cc](https://github.com/RawTherapee/RawTherapee/blob/ed85e6628fdc7a7ef305cb8c32c7075f70111abf/rtengine/lcp.cc),
    GPL-3, compatible with this AGPL-3 fork.
  - It notes that "the Adobe technical paper has a bug here": the focal length scales by the
    longer side, but the centre scales by width and height separately ([L118-142](https://github.com/RawTherapee/RawTherapee/blob/ed85e6628fdc7a7ef305cb8c32c7075f70111abf/rtengine/lcp.cc#L118-L142)).
  - It interpolates between measurements linearly in log focal length, mixes in aperture for
    vignetting and focus distance for distortion and CA, and drops outlier measurements first
    ([L227-534](https://github.com/RawTherapee/RawTherapee/blob/ed85e6628fdc7a7ef305cb8c32c7075f70111abf/rtengine/lcp.cc#L249-L534)).
  - Adobe's paper says "The LCP file format itself does not dictate how the interpolation should
    be done" (p. 9), so Lightroom's exact interpolation is unknown. That makes this "close", as
    #4 rated it, not exact.
- **Lensfun can read LCPs too.**
  - `apps/lensfun-convert-lcp` converts them into Lensfun's native `acm` models ([LF apps/lensfun-convert-lcp](https://github.com/lensfun/lensfun/blob/698cc51ba21a6a5e8c1bee8179b7ce4a5c900364/apps/lensfun-convert-lcp)).
  - It keeps only one measurement per focal length for distortion and CA (largest distance,
    aperture nearest f/8), and drops the green CA model.
  - That loses detail Lightroom uses, so read the LCP directly instead.
- **Licence.**
  - No Adobe text found grants or restricts use of the LCPs that ship with Camera Raw. The files
    carry no notice, and the paper documents the format for implementers.
  - The safe reading matches the DCP decision in #16: read Cal's own copies, privately, and never
    redistribute them.
  - Not read: the Camera Raw / Lightroom EULA and the Lens Profile Creator terms.
- **Coverage.**
  - Cal's Mac has 3,164 LCPs. They include every Nikon and Canon lens Cal used, among them the
    D3200's kit `AF-S DX NIKKOR 18-55mm f3.5-5.6G VR` and the 1100D's `EF-S 18-55mm f3.5-5.6 IS II`.
  - There is nothing for Panasonic's own MFT lenses: no `Panasonic/` folder exists. The only
    Panasonic-mount LCPs are third-party lenses filed under Bower, Rokinon and similar.

### The raw's own correction: Panasonic RW2

- **Where it is.** PanasonicRaw IFD0 tag `0x0119` is `DistortionInfo`, "Lens distortion
  correction information": 16 int16 words, with checksums in words 0, 1, 14 and 15
  ([ET PanasonicRaw.pm L272-275, L434-491](https://github.com/exiftool/exiftool/blob/7326db194efdfa620d16994b3e33e536850490dc/lib/Image/ExifTool/PanasonicRaw.pm#L272-L275)).
  - Words 2, 4, 8, 9 and 11 are `DistortionParam02`…`11`, each `value / 32768`.
  - Word 5 is `DistortionScale`, `1 / (1 + value/32768)`.
  - Word 7 (low 4 bits) is `DistortionCorrection`, On or Off.
- **Cal's files have it.** In `2024/06/20/P1566529.RW2` (GH5, 12-60 at 12 mm), ExifTool 13.25
  on kata reads `DistortionCorrection: On`, Param08 0.1238, Param04 −0.0068, Param11 −0.0256 and
  scale 1.00098: strong barrel at the wide end, as expected.
- **Only distortion has parameters.**
  - Tag `0x011b` is present in Cal's file, but ExifTool only notes "chromatic aberration
    correction (ref 3)" ([ET L276](https://github.com/exiftool/exiftool/blob/7326db194efdfa620d16994b3e33e536850490dc/lib/Image/ExifTool/PanasonicRaw.pm#L276))
    and nobody decodes it.
  - Vignetting has only an on/off flag, `ShadingCompensation` (Panasonic makernote 0x8a,
    [ET Panasonic.pm L1156-1163](https://github.com/exiftool/exiftool/blob/7326db194efdfa620d16994b3e33e536850490dc/lib/Image/ExifTool/Panasonic.pm#L1156-L1163)).
    It is Off in Cal's file.
- **The formula.** Raphaël Rigo reverse-engineered it against Adobe DNG Converter output
  ([trou/panasonic-rw2 notes.txt L27-59](https://github.com/trou/panasonic-rw2/blob/edd796563e8f836da2becef40a37bce734971d3a/notes.txt#L27-L59)):
  - `a = scale·w8/32768`, `b = scale·w4/32768`, `c = scale·w11/32768`, with `scale = 1/(1 + w5/32768)`
  - `Ru = Rd + a·Rd³ + b·Rd⁵ + c·Rd⁷`
  - applied only when word 7 is 1. He is "not 100% sure for c".
  - ExifTool's comment instead puts `scale` on `Rd` as well ([ET L435](https://github.com/exiftool/exiftool/blob/7326db194efdfa620d16994b3e33e536850490dc/lib/Image/ExifTool/PanasonicRaw.pm#L435)).
    The two differ by the 0.1 % in scale, and an image will have to settle it.
- **Who applies it.**
  - darktable master does, since PR [#21656](https://github.com/darktable-org/darktable/pull/21656)
    (merged 29 July 2026; not in 5.6.2). It follows Rigo, normalises radius to the half-diagonal,
    inverts with two fixed-point iterations, and does distortion only
    ([DT exif.cc L1885-1942](https://github.com/darktable-org/darktable/blob/8623a7995881c8dcb23602f60dcfc8da71d15ab8/src/common/exif.cc#L1885-L1942),
    [lens.cc L2732-2777](https://github.com/darktable-org/darktable/blob/8623a7995881c8dcb23602f60dcfc8da71d15ab8/src/iop/lens.cc#L2732-L2777)).
    That is the code to copy (GPL-3, into an AGPL-3 fork: compatible).
  - ART and RawTherapee read embedded corrections for other makers only
    ([ART lensexif.cc L719-722](https://github.com/artpixls/ART/blob/ec05f66d8b4235dc430a255fceef4a6ae92633a0/src/engine/lensexif.cc#L719-L722),
    [RT lensmetadata.cc L160](https://github.com/RawTherapee/RawTherapee/blob/ed85e6628fdc7a7ef305cb8c32c7075f70111abf/rtengine/lensmetadata.cc#L160)).
- **LibRaw does not expose it.** `libraw_panasonic_makernotes_t` has no distortion fields, and
  `parse_tiff_ifd` skips 0x0119. The bytes reach a caller only through the generic `exif_cb`
  callback ([libraw_types.h L583-602](https://github.com/LibRaw/LibRaw/blob/1ff8b4c4d8c3f752971b8304cc17ed0b532a276e/libraw/libraw_types.h#L583-L602),
  [tiff.cpp L65-70](https://github.com/LibRaw/LibRaw/blob/1ff8b4c4d8c3f752971b8304cc17ed0b532a276e/src/metadata/tiff.cpp#L65-L70)).
  Fotufilm already has a minimal TIFF directory reader for the DNG lens tags
  (`DNGOpcodes.swift`, "Minimal TIFF directory reader"). Reading one more tag from an RW2's IFD0
  is the same job.
- **What Lightroom does.**
  - Adobe's lens-profile support page says MFT corrections for "all Micro 4/3 (MFT) lenses and
    cameras, including Panasonic, Olympus…" happen "automatically without your interaction"
    ([helpx](https://helpx.adobe.com/x-productkb/multi/lens-profile-support.html); seen only as a
    search snippet, because the page returned 403).
  - That it cannot be switched off rests on community posts, not Adobe text.
  - Cal's Mac has no `Panasonic` folder under `LensProfiles/1.0`; the only Panasonic-mount LCPs
    are for Bower, Rokinon and similar third-party lenses. So for the 12-60 and 45-150, the
    embedded correction is the only Adobe-sanctioned data there is.
  - `crs:LensProfileIsEmbedded` (boolean, new in ACR 13,
    [ET XMP.pm L1811](https://github.com/exiftool/exiftool/blob/7326db194efdfa620d16994b3e33e536850490dc/lib/Image/ExifTool/XMP.pm#L1811))
    records when the active profile is a built-in one.

### The raw's own correction: Pixel DNG

The DNG `WarpRectilinear` (OpcodeList3) and `GainMap` (OpcodeList2) opcodes are covered by engine
fixes 2 and 3 in `raw-and-jpeg-input-processing.md`, and Fotufilm's `DNGOpcodes.swift` already
reads WarpRectilinear and FixVignetteRadial. Camera Raw also ships LCPs under `Google/`, but the
DNG's own opcodes describe that unit's calibration and are what Lightroom applies to a DNG.

### Lensfun

- **Licence.** The library is LGPL-3 and its apps are GPL-3. The README says: "The lens database
  is licensed under the Creative Commons Attribution-Share Alike 3.0 license (CC BY-SA 3.0)"
  ([LF README L36-59](https://github.com/lensfun/lensfun/blob/698cc51ba21a6a5e8c1bee8179b7ce4a5c900364/README.md#L36-L59)).
  CC BY-SA's attribution and share-alike conditions apply when the data is shared. A private
  fork that is never distributed owes nothing. If it ever were distributed, the data would need
  its attribution and licence carried along, as `fotufilm-engine-capabilities.md` already notes.
- **Releases.** The last release is v0.3.4 (2023-07-12). The database is updated separately
  through `lensfun-update-data` from `lensfun.github.io/db/`
  ([LF apps/lensfun-update-data](https://github.com/lensfun/lensfun/blob/698cc51ba21a6a5e8c1bee8179b7ce4a5c900364/apps/lensfun-update-data#L4-L32)).
- **Coverage of Cal's lenses.** Calibrations by number of focal lengths. Vignetting is given as
  the total number of points.

| Lens | Entry | Distortion | TCA | Vignetting |
|---|---|---|---|---|
| Nikon AF-S DX 18-55 G VR (D3200 kit) | [slr-nikon.xml L1122](https://github.com/lensfun/lensfun/blob/698cc51ba21a6a5e8c1bee8179b7ce4a5c900364/data/db/slr-nikon.xml#L1122-L1191) | ptlens ×8 | — | 52 |
| Nikon AF-S DX 18-55 G ED II | not present (the VR II is, [L1193](https://github.com/lensfun/lensfun/blob/698cc51ba21a6a5e8c1bee8179b7ce4a5c900364/data/db/slr-nikon.xml#L1193-L1220)) | — | — | — |
| Nikon AF-S DX 55-200 G ED VR II | [L6695](https://github.com/lensfun/lensfun/blob/698cc51ba21a6a5e8c1bee8179b7ce4a5c900364/data/db/slr-nikon.xml#L6695-L6766) | ptlens ×6 | poly3 ×6 | 50 |
| Nikon AF-S DX 55-200 G ED (non-VR) | [L2086](https://github.com/lensfun/lensfun/blob/698cc51ba21a6a5e8c1bee8179b7ce4a5c900364/data/db/slr-nikon.xml#L2086-L2101) | poly3 ×6 | — | — |
| Canon EF-S 18-55 IS II | [slr-canon.xml L1555](https://github.com/lensfun/lensfun/blob/698cc51ba21a6a5e8c1bee8179b7ce4a5c900364/data/db/slr-canon.xml#L1555-L1625) | ptlens ×7 | ×4 | 50 |
| Lumix G Vario 12-60 f/3.5-5.6 | [mil-panasonic.xml L679](https://github.com/lensfun/lensfun/blob/698cc51ba21a6a5e8c1bee8179b7ce4a5c900364/data/db/mil-panasonic.xml#L679-L698) | ptlens ×5 | poly3 ×5 | — |
| Lumix G Vario 45-150 f/4-5.6 | [mil-panasonic.xml L1974](https://github.com/lensfun/lensfun/blob/698cc51ba21a6a5e8c1bee8179b7ce4a5c900364/data/db/mil-panasonic.xml#L1974) | ptlens ×6 | ×8 | 66 |

  The bodies (D3200, D40, EOS 1100D, DC-GH5) all have camera entries.

- **Two caveats for MFT.**
  - Lensfun's calibration tutorial says to make sure "no corrections are applied by the camera"
    ([LF tutorial L242-244](https://github.com/lensfun/lensfun/blob/698cc51ba21a6a5e8c1bee8179b7ce4a5c900364/docs/calibration_tutorial/lens_calibration_tutorial.rst#L242-L244)).
    So a Lensfun profile replaces the RW2's embedded correction; it does not add to it.
  - The 45-150 entry has no `<aspect-ratio>`, so Lensfun assumes 3:2 for a lens calibrated on a
    4:3 GX7 ([LF manual L523-528](https://github.com/lensfun/lensfun/blob/698cc51ba21a6a5e8c1bee8179b7ce4a5c900364/docs/manual-main.txt#L523-L528)).
    Its distortion would be applied with the wrong radius unless that is patched.
- **Normalisation, for converting.** For distortion and TCA, r = 1 is half the shorter side. For
  `pa` vignetting, r = 1 is half the diagonal
  ([LF modifier.cpp L28-33](https://github.com/lensfun/lensfun/blob/698cc51ba21a6a5e8c1bee8179b7ce4a5c900364/libs/lensfun/modifier.cpp#L28-L33)).
  Fotufilm already takes Lensfun's three distortion models (`poly3`, `poly5`, `ptLens`) and its
  TCA models as-is (`LensCorrection.swift`). Its catalogue ships empty and is imported by the
  user (`fotufilm-engine-capabilities.md`).

Lensfun is the only source that is open and covers every lens Cal owns. But it would lose
fidelity on every imported Lightroom edit (Adobe measured differently), and it duplicates what
the RW2 and the DNG already say. Keep it as the fallback for a lens no other source covers.

## How Lightroom's `crs:` lens settings map

Tag names and types are from ExifTool's crs table
([ET XMP.pm L1407-1895](https://github.com/exiftool/exiftool/blob/7326db194efdfa620d16994b3e33e536850490dc/lib/Image/ExifTool/XMP.pm#L1407)).
The ranges in the third column are Lightroom's sliders as commonly documented; they were not
checked against Adobe's help, which returned 403. The use counts are from Cal's sidecars.

| `crs:` tag | ET line | What it means | Where it goes | Cal's use |
|---|---|---|---|---|
| `LensProfileEnable` (0/1) | L1601 | Profile corrections on or off | Turns the profile stage on or off | 599 on |
| `LensProfileSetup` (`LensDefaults`, `Auto`, `Custom`) | L1602 | How the profile was chosen | Stored as is. The profile actually used is named by the next three tags | 599 LensDefaults |
| `LensProfileName`, `LensProfileFilename` | L1603-1604 | Which LCP was used | Find the file in `profiles/` | 7 distinct |
| `LensProfileDigest` | L1605 | MD5 of the LCP file (verified above) | Primary lookup key. A mismatch means "profile missing" | 7 distinct, all found |
| `LensProfileDistortionScale`, `…ChromaticAberrationScale`, `…VignettingScale` (0–200, 100 = as profiled) | L1606-1608 | How much of each correction | Three Amount sliders scaling each part (Fotufilm's `scaled(by:)`, per part instead of one `lensAmount`). Whether 200 doubles linearly is unverified | 19 distortion and 13 vignetting values ≠ 100 |
| `LensProfileIsEmbedded` (bool) | L1811 | The active profile is a built-in one (MFT, embedded) | Set on import when the RW2's own correction is used. Not a choice in the editor | 1 (False) |
| `LensProfileMatchKey*` | L1712-1720 | The camera and lens the profile was matched to | Kept for reference only | — |
| `LensManualDistortionAmount` (−100…100) | L1609 | Manual distortion, on top of the profile | Fotufilm's `lensDistortion` (−1…1), with Lightroom's range per ADR 0003. The response is approximate | 1 file (+31) |
| `VignetteAmount`, `VignetteMidpoint` | L1472-1473 | Manual **lens** vignetting (not post-crop) | Fotufilm's `lensVignetting` takes Amount; Midpoint has no counterpart yet | 0 files |
| `ChromaticAberrationR`, `ChromaticAberrationB` | L1425-1426 | Older manual CA sliders | Fotufilm's `lensRedCyan` / `lensBlueYellow` | 0 files |
| `AutoLateralCA` (0/1) | L1623 | "Remove Chromatic Aberration": CA found by analysing the image, not from the profile | Needs its own CA detector; Fotufilm has none | 3 files |
| `DefringePurple*`, `DefringeGreen*` | L1642-1647 | Defringe (longitudinal CA) | Not in Fotufilm (`fotufilm-engine-capabilities.md`) | 1 file |
| `PerspectiveUpright`, `Perspective*`, `Upright*` | L1612-1710 | Transform / Upright | Geometry, not lens data. Handled with crop | 123 (per #4) |

So the profile data's source never changes the edit's fields. An edit records which profile (by
filename and digest) and how much of each part. For an RW2, it records that the built-in
correction was used and how much. A new edit on a NEF that Lightroom never touched gets the LCP
that Lightroom's own matching would choose, with `LensProfileSetup = Auto`.

## What this means for the map

- **Wave 7 (lens) needs four pieces.** None needs a new Halide stage, because the correction
  stays in the host's radius table:
  1. an LCP reader, ported from RawTherapee's `lcp.cc`, which feeds `PlaneWarp`, the vignette and
     per-channel CA;
  2. an RW2 `DistortionInfo` reader, after darktable's, numerically inverted into the radius table;
  3. Fotufilm's existing DNG opcode path, once fixes 2 and 3 have landed;
  4. three Amount sliders, replacing Fotufilm's single `lensAmount`.
- **Profiles live with the DCPs.**
  - Copy `LensProfiles/1.0` from Cal's Mac into the private `profiles/` folder on tjuta that #16
    sets up for DCPs. All of it is ~3,200 files; only the matched handful is needed.
  - Look each profile up by `LensProfileDigest` first, then by `LensProfileFilename`.
  - A sidecar whose digest matches no file renders without its profile, and the editor says so.
- **Precedence on a photo:**
  1. the profile the edit names;
  2. otherwise the raw's own correction (RW2, DNG);
  3. otherwise an LCP matched by camera and lens;
  4. otherwise a Lensfun entry, if Cal has imported one;
  5. otherwise none.

  For MFT, Lightroom treats the embedded correction as always on. The one GH5 edit that names a
  Leica M LCP is an oddity to check by hand.

## Not verified

- Whether Lightroom renders the **recorded** `LensProfileFilename` or re-matches the lens on load
  when `LensProfileSetup` is `LensDefaults`. This decides how the 389 mismatched 18-55 photos
  look. To check, open one in Lightroom Classic on Cal's Mac and read the Lens Corrections panel.
- Adobe's own text on MFT built-in correction, and whether it can be switched off. The help page
  returned 403; this rests on a search snippet and community posts.
- Whether Lightroom's built-in MFT correction also corrects CA or vignetting. The RW2 carries
  parameters only for distortion.
- Rigo's and ExifTool's versions of the RW2 formula differ in where `scale` goes. Settle it
  against a Lightroom export of `P1566529.RW2`.
- Whether Adobe DNG Converter writes the RW2 correction as a WarpRectilinear opcode. Converting
  one RW2 and running `exiftool -OpcodeList3` would answer it, and give a reference for testing
  the RW2 reader.
- The 4,810 RW2s in the waiting takeout were not scanned for camera and lens.
- The Camera Raw / Lightroom EULA wording on LCPs (as for DCPs in #4).
