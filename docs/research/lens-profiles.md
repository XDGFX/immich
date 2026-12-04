# Where profiled lens corrections come from

Research for [#23](https://github.com/XDGFX/immich/issues/23), read on 2026-12-04. This is a
second, parallel run. The resolution on the map is the one in `research/lens-correction-sources`,
and the points where this run differs are listed in the second comment on #23. The question:
should distortion, vignetting and lateral chromatic aberration (CA) corrections come from Lensfun,
Adobe's lens profiles (`.lcp`), or data the raw carries itself? Terms follow `GLOSSARY.md`.

Pinned sources: Lensfun [`698cc51b`][LF], darktable [`8623a799`][DT], RawTherapee
[`ed85e662`][RT], ExifTool [`7326db19`][ET], Fotufilm `fotufilm-android` at `55748304`.

## Answer

Use all three, in a fixed order per original:

1. **Data the original carries, when it has any.** This means DNG opcodes (Pixel 10, DJI, and DNGs
   written by Lightroom) and Panasonic RW2 distortion. This is what Lightroom applies as a
   "built-in" profile. For these cameras Adobe ships no `.lcp`, so following the file is also how
   we match Lightroom.
2. **Adobe's `.lcp` profiles, read at run time from a private folder.** They cover every Nikon and
   Canon lens that Cal's Lightroom edits used. A Lightroom edit names the exact file
   (`crs:LensProfileFilename`), so an import can pick the same profile Lightroom used. They are
   used privately and never shipped, the same rule as the Adobe DCPs in #16 and the VSCO DCPs
   in #13.
3. **Lensfun, for what neither covers.** That means CA and vignetting on the GH5 lenses, the Samyang
   10 mm, and the non-VR Nikon 55-200 if we want a measured profile of the right lens. The data is
   CC BY-SA 3.0. That puts no duty on private use, and it asks only for attribution if the data is
   ever baked into an image someone else receives.

The engine already has the right shape for this. Fotufilm's lens stage takes JSON profiles with
poly3/poly5/ptlens distortion, pa vignetting and linear/poly3 CA, plus DNG WarpRectilinear and
FixVignetteRadial. Its bundled catalogue is empty. Four things are missing:

- **the Adobe camera model** (k1–k3 radial plus tangential distortion, α/β CA and α1–α3
  vignetting, all in focal-length units);
- **a Panasonic `0x0119` decoder**;
- **GainMap when it appears in OpcodeList3** (the DJI MC211 puts it there);
- **per-component Lightroom scales** in place of Fotufilm's single *Amount*.

Two side findings change the numbers in the ticket:

- **The takeout's "raws" are mostly not raws.** Of 4,822 `.RW2` files in the takeout, 4,688 are
  under 5 MB. Every one sampled was a JPEG (Picasa, 16 MP, sometimes cropped) that kept the `.RW2`
  name. Only one 23.7 MB file is a real GH5 raw. The `.NEF` (3,327 of 3,347 under 5 MB) and `.CR2`
  (all 70) look the same. These files carry no correction data, and whatever was applied is
  already baked in. The takeout's DNGs are real (3,967 over 5 MB; sampled ones are Pixel 10 with
  opcodes).
- **The real GH5 raws are the 2,172 RW2 already in the library** (sampled ones are 24 MB).

## Which lenses Cal uses

A 1-in-20 sample (435 files) of the 8,698 raws in `/Volumes/tjuta/Photos`, using
`exiftool -LensID -LensModel`, scaled by 20:

| Camera | Lens (ExifTool LensID) | ≈ files |
|---|---|---|
| Nikon D3200 | AF-S DX Zoom-Nikkor 18-55mm f/3.5-5.6G ED II | 2,800 |
| Nikon D3200 / D40 | AF-S DX Zoom-Nikkor 55-200mm f/4-5.6G ED (non-VR) | 2,300 |
| Panasonic GH5 | Lumix G Vario 12-60mm F3.5-5.6 Asph. Power OIS | 1,700 |
| Nikon D3200 / D40 | Manual lens, no CPU | 760 |
| Panasonic GH5 | Lumix G Vario 45-150mm F4.0-5.6 Asph. Mega OIS | 460 |
| Google Pixel (2016–2019, "Pixel") | fixed | 280 |
| Nikon D3200 | Samyang 10mm f/2.8 ED AS NCS CS | 120 |
| Canon EOS 1100D | EF-S 18-55mm f/3.5-5.6 IS II | 120 |
| DJI MC211 | fixed | 100 |
| Canon 5D Mark III | Tamron SP 24-70 f/2.8 Di VC USD G2 (A032) | 20 |

The Pixel 10 DNGs are in the takeout (3,967 real DNGs; samples are `Pixel 10` or older `Pixel`).
Manual lenses report no identity, so no profile can be matched automatically. Only a hand-picked
profile can correct them.

## Coverage by source

D = distortion, V = vignetting, CA = lateral chromatic aberration.

| Lens | Adobe `.lcp` on Cal's Mac | Lensfun master | In the file |
|---|---|---|---|
| Nikon 18-55 ED II | **Exact** (`NIKON D90 (… 18-55mm f3.5-5.6G ED II) - RAW.lcp`) | Only the ED (mark I), D only, ptlens ([`slr-nikon.xml` L1103][LF-n1855]) | Nothing usable (see below) |
| Nikon 55-200 non-VR | **None.** Only VR (mark I) and VR II | D only ([`slr-nikon.xml` L2088][LF-n55200]) | Nothing usable |
| Panasonic 12-60 f/3.5-5.6 | None (no Panasonic folder) | D + CA, no V ([`mil-panasonic.xml` L681][LF-p1260]) | **D** in RW2 tag `0x0119` |
| Panasonic 45-150 | None | D + CA + V ([`mil-panasonic.xml` L1976][LF-p45150]) | **D** in `0x0119` |
| Samyang 10 mm | None found | D + CA, one focal ([`slr-samyang.xml` L29][LF-sam10]) | n/a |
| Canon 18-55 IS II | **Exact** (`Canon EOS 50D (… IS II) - RAW.lcp`) | D + CA + V ([`slr-canon.xml` L1557][LF-c1855]) | Nothing parsed by any open tool |
| Tamron A032 | None found | D + CA + V | n/a |
| Pixel (first generation) | **Yes** (`Google Pixel - RAW.lcp`, D only) | None (phones: iPhones only) | GainMap ×4 (shading), **no** WarpRectilinear |
| Pixel 10 | None (Adobe has Pixel 1–3 only) | None | GainMap ×4 + **WarpRectilinear** |
| DJI MC211 | None (Adobe's DJI list stops at older models) | None | GainMap + **WarpRectilinear** in OpcodeList3 |

Cal's Mac has 3,164 `.lcp` files in `/Library/Application Support/Adobe/CameraRaw/LensProfiles/1.0`,
installed with Lightroom Classic. There is no Panasonic or Olympus folder. Adobe corrects Micro
Four Thirds lenses from the raw's own data ("Lens correction for all Micro 4/3 (MFT) lenses …
happens automatically", [Adobe lens profile support][ADOBE-mft]).

Nikon profiles are calibrated on a D90 or D300. Both are DX bodies, the same format as the D3200.
Canon profiles are calibrated on a 50D, which shares the 1100D's 1.6 crop. `.lcp` profiles scale
by `SensorFormatFactor`, so these fit.

## What Cal's Lightroom edits record

A 1-in-8 sample of the 3,416 `.xmp` sidecars (427 files). 151 have lens fields, which means they
were developed. The earlier full count in
`matching-lightroom-processing.md` (branch `research/matching-lightroom-processing`) found 599
sidecars with a profile on: Nikon 55-200 VR II profile 439, Nikon 18-55 78, Canon 18-55 75.

| Field | Values seen (sample) |
|---|---|
| `LensProfileEnable` | 1 ×77, 0 ×74 |
| `LensProfileSetup` | `LensDefaults` ×81, `Custom` ×68 |
| `LensProfileName` / `Filename` | `Adobe (Nikon AF-S DX NIKKOR 55-200mm f/4-5.6G ED VR II)` / `NIKON D300 (… VR II) - RAW.lcp` ×55; Nikon 18-55 ED II ×9; Canon 18-55 IS ×9; Nikon 50mm f/1.8D ×3; Canon 18-55 IS STM ×1 |
| `LensProfileDistortionScale` | 100 ×72, 49 ×3, 89, 0 |
| `LensProfileVignettingScale` | 100 ×73, 90 ×4 |
| `LensProfileChromaticAberrationScale` | 100 ×77 |
| `LensManualDistortionAmount`, `VignetteAmount` | 0 in all |
| `AutoLateralCA` | 0 ×150, 1 ×1 |
| `DefringePurpleAmount` | 0 ×148, 15 ×1 |

Four things stand out:

- **The 55-200 profile in Cal's edits is for a different lens.** Cal's 55-200 is the non-VR model,
  and Adobe has no profile for it. Lightroom was set to the VR II profile by hand, which is why most
  of those edits are `Custom`. An import should keep that choice, because it reproduces the
  Lightroom edit. Whether a Lensfun profile of the right lens (distortion only) should be the
  *default* for new edits is a separate question.
- **The Canon edits use the IS profile on an IS II lens.** `Canon EOS 50D (… IS).lcp` is a JPEG
  profile, not a raw one. That fits Lightroom's choice under `LensDefaults` when no exact match
  existed at the time.
- **Nearly no manual lens settings are used.** Manual distortion, manual vignetting, Remove CA and
  defringe are almost never set.
- **One GH5 edit shows what the built-in profile does** (`2024/06/24/P1566726`). The sidecar has
  `LensProfileEnable="0"`. Lightroom's Enhanced-NR DNG made from that raw still carries an
  OpcodeList3 `WarpRectilinear` with **three planes**, each with slightly different coefficients
  (kr0 0.9820 / 0.9816 / 0.9816). So for MFT, Lightroom applies distortion *and* lateral CA from
  the raw whatever the profile switch says, and the result can be read back in Adobe's own
  numbers. It wrote no FixVignetteRadial. That shot had in-camera Shading Compensation off and
  Distortion Correction on.

## The sources in detail

### Lensfun

- **Licence.** The library (`libs/`) is LGPL-3. The apps, including `lensfun-convert-lcp` and
  `lensfun-update-data`, are GPL-3. "The lens database is licensed under the Creative Commons
  Attribution-Share Alike 3.0 license" ([`README.md` L36-59][LF-readme];
  `data/COPYING.CC_BY-SA_3.0`).
  - We would not link the library: Fotufilm implements the models itself. Only the XML data is
    used, converted to Fotufilm's JSON.
  - ShareAlike applies only when an adaptation is shared. A private fork owes nothing. If the
    data is ever in an image given to someone else, it needs attribution and the same licence.
- **Models** ([`lensfun.h.in` L527-765][LF-models]):
  - Distortion: poly3 `r_d = r_u(1−k1+k1r_u²)`, poly5, ptlens `a r³+b r²+c r+(1−a−b−c)`, and
    `acm` (Adobe's model).
  - CA: linear, poly3, acm.
  - Vignetting: pa `1+k1r²+k2r⁴+k3r⁶`, and acm.
  - The XSD allows only the non-acm models, and no master entry uses acm. acm exists only for
    converted Adobe profiles.
- **Keys.** Distortion and CA are keyed by focal length; vignetting by focal length, aperture and
  distance ([`lensfun.h.in` L781-788][LF-models]). Each lens has a calibration crop factor.
- **Matching.** A lens matches only if it contains every word of the description, with mount
  and crop filters ([`lensfun.h.in` L1690-1728][LF-find]; [`database.cpp` L1252-1367][LF-score]).
  Fotufilm has its own word-overlap matcher (threshold 0.6, `LensProfile.swift:214-267`), which
  ignores mount, crop and distance.
- **Updates.** `lensfun-update-data` downloads versioned tarballs listed in `versions.json`
  ([`apps/lensfun-update-data` L4-32][LF-update]). The fork can pin one database version, convert
  it at build time, and keep it out of the image if attribution is a concern.
- **Fotufilm's importer is gone.** `LensCatalogueStore.swift:12-13` says
  `tools/import-lensfun.swift` converts Lensfun. That file is not in the repo and has no history,
  so a converter has to be written again.

### Adobe lens profiles (`.lcp`)

- **Format.** An `.lcp` is XMP in the `stCamera:` namespace
  (`http://ns.adobe.com/photoshop/1.0/camera-profile`). It holds one `rdf:li` per calibrated
  focal length, aperture and focus distance, each with a `PerspectiveModel` (or `FisheyeModel`)
  and optional `ChromaticRedGreenModel`, `ChromaticBlueGreenModel` and `VignetteModel`. See
  ExifTool's struct ([`XMP.pm` L1349-1383][ET-stcam]) and, for example,
  `Google/Google Pixel 2 - RAW.lcp`.
- **Equations.** These come from the [Adobe Camera Model][ACM] paper (March 2010):
  - Distortion (p. 4): `x_d = (1+k1r²+k2r⁴+k3r⁶)x + 2(k4y+k5x)x + k5r²`, with x in units of the
    focal length (`FocalLengthX = f / longer side`). `RadialDistortParam1-3` are k1–k3, and
    `TangentialDistortParam1-2` are k4/k5 (p. 13).
  - CA (pp. 6-7, 16): red and blue are each a full distortion model relative to green, with a
    required `ScaleFactor` (α0/β0).
  - Vignetting (pp. 7-8, 17): `I = I_ideal·(1+α1r²+α2r⁴+α3r⁶)`, the same for every channel.
  - `ApertureValue` is APEX, not an f-number (p. 12). `lensfun-convert-lcp` appears to copy it
    straight into an f-number ([L672, L773-786][LF-lcpconv]), so we should convert it
    ourselves.
  - RawTherapee implements the model and its interpolation, and notes an error in Adobe's paper
    ([`lcp.cc` L118, L249][RT-lcp]). It is GPL, so we read it for reference and don't copy it.
- **Licence.** No Adobe text covers `.lcp` files specifically. Adobe's General Terms §3.6
  ("Content Files") grant a personal, non-transferable licence and forbid distributing such files
  on their own ([Adobe General Terms][ADOBE-terms]). Reading the files from Cal's own install at
  run time and never shipping them stays inside that. This is the same reasoning as for Adobe
  DCPs in #16, and it is an inference, not an Adobe statement.
- **Practical rule.** Copy the `LensProfiles/1.0` folder to a private, mounted folder on uluru for
  `immich-render`. The browser fetches the one profile it needs from our server. No `.lcp` goes
  in the repo, an image, or the browser bundle. The fork must still work without the folder.

### Data the original carries

- **DNG opcodes** ([DNG 1.7.1][DNG], ch. 7):
  - `WarpRectilinear` (ID 1) has one polynomial per plane, so three planes also carry lateral CA.
  - `FixVignetteRadial` (ID 3).
  - `GainMap` (ID 9).
  - OpcodeList2 runs before demosaic; OpcodeList3 after.
- **Fotufilm's DNG support** (`DNGOpcodes.swift:47-153`):
  - It reads WarpRectilinear and FixVignetteRadial from List2/3.
  - It refuses warps with tangential terms or a centre more than 0.1 % off. The Pixel 8 Pro
    sample's centre is 0.126 % off, so its warp is refused (engine fix 3). The Pixel 10's centre
    was not measured.
  - It ignores GainMap. The Pixel's OpcodeList2 shading maps are engine fix 2.
  - The DJI MC211 has GainMap in **OpcodeList3** (exiftool: `OpcodeList3: GainMap,
    WarpRectilinear`). Fix 2 as written only parses OpcodeList2, so the DJI's vignetting would
    stay uncorrected.
- **Panasonic RW2** has tag `0x0119` DistortionInfo, distortion only:
  - ExifTool gives `Ru = scale·(Rd + a·Rd³ + b·Rd⁵ + c·Rd⁷)` ([`PanasonicRaw.pm` L272-276,
    L434-435][ET-pana]).
  - Tag `0x011b` holds CA correction and is undecoded.
  - darktable master parses `0x0119` (16 × int16, with an enable flag), and it is unreleased in
    5.8 ([`exif.cc` L1887-1930][DT-pana]).
  - RawTherapee has a parser but turns it off as "not stable" ([`lensmetadata.cc`
    L626-634][RT-pana]).
  - In-camera Shading Compensation, when it is on, already removes vignetting from the raw data,
    and darktable checks for this ([`exif.cc` L2094][DT-shade]).
  - On the real GH5 raw sampled at 150 mm, `DistortionCorrection: Off` with zero parameters,
    which is expected at the long end.
- **Nikon NEF.** Maker note `0x002b` DistortInfo holds only an on/off byte. Real coefficients
  (`RadialDistortionCoefficient1-3`, `VignetteCoefficient1-3`) are documented only for Z-series
  NEFInfo ([`Nikon.pm` L2097-2100, L12366-12425][ET-nikon]). So the D3200 and D40 carry nothing
  usable. This is inferred: the tables document no older bodies.
- **Canon CR2.** No open parser for Canon's correction data exists. Not checked further.
- **Adobe-written DNGs** (pano merges, Enhanced NR):
  - These carry the corrections Lightroom applied at the time as opcodes, or already in the
    pixels for panoramas.
  - They should be treated like any DNG: follow the opcodes, and use no profile on top.
  - Lightroom-mobile DNGs (4 `LRM_` files in the library, about 170 in all) were not sampled.

## How Lightroom's `crs:` lens fields map onto this

ADR 0003 means our lens controls take these parameters directly. Fotufilm's current controls
(`controls.json:3226-3460`) differ: one *Amount* 0–1, and manual sliders −1…1. The table shows
what we would store.

| `crs:` field | Our edit |
|---|---|
| `LensProfileEnable` 0/1 | Profile correction on/off. Embedded corrections from the file stay on whatever this says, as in Lightroom (see the GH5 edit above). |
| `LensProfileSetup` `LensDefaults` / `Auto` | Automatic choice: embedded data, else the `.lcp` that matches, else Lensfun. |
| `LensProfileSetup` `Custom` + `LensProfileFilename` / `LensProfileName` | A pinned profile. Store the file name and display name. `LensProfileDigest` identifies the exact file version, if we want to warn when the installed profile has changed. |
| `LensProfileIsEmbedded` | Source = the file's own data. |
| `LensProfileDistortionScale`, `…VignettingScale`, `…ChromaticAberrationScale` | Three scales, 0–200, default 100, replacing Fotufilm's single *Amount*. Lightroom says 100 applies the profile fully and more corrects further ([Adobe help][ADOBE-lens]). The 0–200 range is from Lightroom's UI; no Adobe document states it. |
| `LensManualDistortionAmount` | Manual distortion, −100…100. Fotufilm's `lensDistortion` −1…1 is the same idea, with a scale to fix. |
| `VignetteAmount`, `VignetteMidpoint` | Manual lens vignetting. Fotufilm's `lensVignetting` has no midpoint, so one has to be added. |
| `AutoLateralCA` | Lightroom's "Remove Chromatic Aberration", an automatic, image-based correction rather than a profile one. Used once in the sample. It needs its own algorithm or a documented approximation. |
| `DefringePurple*`, `DefringeGreen*` | Defringe. Fotufilm has none. Used once. |
| `LensProfileMatchKey*` | Ignore. They are Lightroom's cache of the match. |

Fotufilm's `lensRedCyan` and `lensBlueYellow` are the old manual CA sliders. Lightroom dropped
them after process 2010. Under ADR 0003 they could go, or stay as an un-imported extra.

## What the engine needs

Ranked by how many of Cal's originals each unblocks:

1. **The Adobe camera model in `LensCorrection`.** It needs k1–k3 plus tangential distortion,
   α/β CA, α1–α3 vignetting, APEX aperture, and interpolation across focal, aperture and distance.
   It also needs an `.lcp` reader. This covers about 5,200 Nikon and Canon raws and every Lightroom
   edit with a profile on.
2. **A Panasonic `0x0119` decoder.** It covers about 2,200 GH5 raws. Lightroom's own DNG of
   `P1566726` gives a ground truth to test against.
3. **Engine fixes 2 and 3, widened.** Apply GainMap from OpcodeList3 too, for the DJI. Accept
   off-centre Pixel warps.
4. **A Lensfun converter to Fotufilm JSON.** It fills CA and vignetting for the GH5 lenses and
   covers the Samyang.
5. **The `crs:` lens mapping and the three scales.**

[LF]: https://github.com/lensfun/lensfun/tree/698cc51ba21a6a5e8c1bee8179b7ce4a5c900364
[DT]: https://github.com/darktable-org/darktable/tree/8623a7995881c8dcb23602f60dcfc8da71d15ab8
[RT]: https://github.com/RawTherapee/RawTherapee/tree/ed85e6628fdc7a7ef305cb8c32c7075f70111abf
[ET]: https://github.com/exiftool/exiftool/tree/7326db194efdfa620d16994b3e33e536850490dc
[LF-readme]: https://github.com/lensfun/lensfun/blob/698cc51ba21a6a5e8c1bee8179b7ce4a5c900364/README.md#L36-L59
[LF-models]: https://github.com/lensfun/lensfun/blob/698cc51ba21a6a5e8c1bee8179b7ce4a5c900364/include/lensfun/lensfun.h.in#L527-L788
[LF-find]: https://github.com/lensfun/lensfun/blob/698cc51ba21a6a5e8c1bee8179b7ce4a5c900364/include/lensfun/lensfun.h.in#L1690-L1728
[LF-score]: https://github.com/lensfun/lensfun/blob/698cc51ba21a6a5e8c1bee8179b7ce4a5c900364/libs/lensfun/database.cpp#L1252-L1367
[LF-update]: https://github.com/lensfun/lensfun/blob/698cc51ba21a6a5e8c1bee8179b7ce4a5c900364/apps/lensfun-update-data#L4-L32
[LF-lcpconv]: https://github.com/lensfun/lensfun/blob/698cc51ba21a6a5e8c1bee8179b7ce4a5c900364/apps/lensfun-convert-lcp#L672
[LF-n1855]: https://github.com/lensfun/lensfun/blob/698cc51ba21a6a5e8c1bee8179b7ce4a5c900364/data/db/slr-nikon.xml#L1103
[LF-n55200]: https://github.com/lensfun/lensfun/blob/698cc51ba21a6a5e8c1bee8179b7ce4a5c900364/data/db/slr-nikon.xml#L2088
[LF-p1260]: https://github.com/lensfun/lensfun/blob/698cc51ba21a6a5e8c1bee8179b7ce4a5c900364/data/db/mil-panasonic.xml#L681
[LF-p45150]: https://github.com/lensfun/lensfun/blob/698cc51ba21a6a5e8c1bee8179b7ce4a5c900364/data/db/mil-panasonic.xml#L1976
[LF-sam10]: https://github.com/lensfun/lensfun/blob/698cc51ba21a6a5e8c1bee8179b7ce4a5c900364/data/db/slr-samyang.xml#L29
[LF-c1855]: https://github.com/lensfun/lensfun/blob/698cc51ba21a6a5e8c1bee8179b7ce4a5c900364/data/db/slr-canon.xml#L1557
[RT-lcp]: https://github.com/RawTherapee/RawTherapee/blob/ed85e6628fdc7a7ef305cb8c32c7075f70111abf/rtengine/lcp.cc#L118
[RT-pana]: https://github.com/RawTherapee/RawTherapee/blob/ed85e6628fdc7a7ef305cb8c32c7075f70111abf/rtengine/lensmetadata.cc#L626-L634
[DT-pana]: https://github.com/darktable-org/darktable/blob/8623a7995881c8dcb23602f60dcfc8da71d15ab8/src/common/exif.cc#L1887-L1930
[DT-shade]: https://github.com/darktable-org/darktable/blob/8623a7995881c8dcb23602f60dcfc8da71d15ab8/src/common/exif.cc#L2094
[ET-stcam]: https://github.com/exiftool/exiftool/blob/7326db194efdfa620d16994b3e33e536850490dc/lib/Image/ExifTool/XMP.pm#L1349-L1383
[ET-pana]: https://github.com/exiftool/exiftool/blob/7326db194efdfa620d16994b3e33e536850490dc/lib/Image/ExifTool/PanasonicRaw.pm#L272-L276
[ET-nikon]: https://github.com/exiftool/exiftool/blob/7326db194efdfa620d16994b3e33e536850490dc/lib/Image/ExifTool/Nikon.pm#L12366-L12425
[ACM]: http://download.macromedia.com/pub/labs/lensprofile_creator/lensprofile_creator_cameramodel.pdf
[DNG]: https://helpx.adobe.com/content/dam/help/en/photoshop/pdf/DNG_Spec_1_7_1_0.pdf
[ADOBE-mft]: https://helpx.adobe.com/x-productkb/multi/lens-profile-support.html
[ADOBE-lens]: https://helpx.adobe.com/camera-raw/using/correct-lens-distortions-camera-raw.html
[ADOBE-terms]: https://www.adobe.com/legal/terms.html
