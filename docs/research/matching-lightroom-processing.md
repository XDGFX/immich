# Matching Lightroom's processing

Research for [#4](https://github.com/XDGFX/immich/issues/4). Read on 2026-12-03. Code is pinned to
darktable [`7c5da0f`](https://github.com/darktable-org/darktable/tree/7c5da0fe20f5c0df6e859b660c0af17fd345c13b),
RawTherapee [`ed85e66`](https://github.com/RawTherapee/RawTherapee/tree/ed85e6628fdc7a7ef305cb8c32c7075f70111abf),
ART [`ec05f66`](https://github.com/artraweditor/ART/tree/ec05f66d8b4235dc430a255fceef4a6ae92633a0),
RAWmakase [`ff762ef`](https://github.com/pch/rawmakase/tree/ff762ef0a34fa198c6609dd073a71695ee27159d),
LightCraft [`10b363c`](https://github.com/storytold/lightcraft/tree/10b363c536e9966c9cfe870a9922748d1e959f57),
and the [DNG SDK 1.7.1](https://download.adobe.com/pub/adobe/dng/dng_sdk_1_7_1.zip).

## Answer

Yes, people have worked on it, and Cal's edits can get close but not exact. One half of Adobe's
pipeline is public as Adobe's own code: white balance, camera profiles (DCP), the Adobe
Color-style look tables, lens profiles (LCP), crop and Upright. The other half, the develop
sliders, is not. Exposure2012 and everything after it has no published maths, so every open
project fits curves to Camera Raw renders.

- **Best evidence:** RAWmakase (MIT, 2026) measures itself against Camera Raw 18.7. As Shot
  white balance lands within Camera Raw's rounding on 521 of 539 photos. Exposure, Whites and
  Blacks come within about 1–2/255 on greys. Clarity +100 and Dehaze are still about 2 ΔE00 off
  on average, and Highlights/Shadows at the extremes are worse.
- **The mature editors do less:**
  - darktable imports about a dozen setting groups, approximately: crop, exposure, blacks,
    clarity, the luma tone curve, HSL, split toning, vignette, grain and spot removal.
  - RawTherapee and ART import no `crs:` settings at all. Both render Adobe DCPs and LCPs
    faithfully.
- **Cal's sidecars are a good case for matching:**
  - Only 1,141 of the 3,416 sidecars hold an edit. All are PV2012 or later, and 1,033 come from
    one camera (Nikon D3200).
  - About half are light (sharpening and a lens profile).
  - The other half are a third-party film-emulation preset: a "Kodak Gold 100" style camera
    profile plus RGB curves, HSL, calibration and grain. Curves, HSL and calibration are all
    deterministic and data-heavy rather than clever.
  - Masks appear in only 44 files.
- **The real obstacles are not maths:**
  - The 347 film-profile sidecars need DCP files that are not on Cal's Mac.
  - Adobe's own DCPs say they may not be used to process non-DNG files.
  - Highlights/Shadows (used in about 530 files) are a local operator nobody has matched exactly.

"Pretty damn close" is realistic for white balance, profile, exposure, whites/blacks, curves,
crop, Upright and lens corrections: the bulk of what Cal used. It is "recognisably the same edit"
for highlights/shadows, HSL, clarity, saturation and grain. It is "same intent only" for
sharpening and noise reduction.

## Verdict per setting group, against Cal's use

"Files" is the number of Cal's 1,141 developed sidecars that set the group away from its default.

| Group | Files | Verdict | Why |
|---|---|---|---|
| White balance temp/tint | 78 changed, all 1,141 need it | **Exact** | Adobe's `dng_temperature.cpp` is public; RAWmakase 521/539 within rounding |
| Camera profile, Adobe Standard | 780 | **Exact**, if Adobe's DCP is used | DNG spec and SDK reference code; see licence below |
| Camera profile, third-party film DCPs | 347 | **Exact if the DCP files are found**, otherwise no | Same DCP maths; files missing |
| Look ("Adobe Color" v2 table) | 24 | **Exact** (decodable) | `crs:Table_*` decoded by SDK `dng_big_table.cpp` |
| Crop, angle, Upright | 110 crop, 123 Upright | **Exact** | Geometry; Upright's candidate transforms are stored as `UprightTransform_N` matrices in the sidecar |
| Lens profile (distortion, vignetting, CA) | 599 | **Close** | LCP model public (RawTherapee `lcp.cc`); Amount scaling unverified |
| Exposure | 355 | **Close** | ~1–2/255 measured by RAWmakase; fitted, not published |
| Whites / Blacks | 480 / 535 | **Close** | Same |
| Point curves, luma and R/G/B | 514 / ~500 | **Close** | Splines; application order (RGB-tone style, ProPhoto) inferred by RAWmakase |
| Parametric curve | 452 (splits), ≤58 (sliders) | **Close** | RawTherapee's Lightroom-style model, used by darktable |
| Calibration (primaries, shadow tint) | 353–403 | **Likely close, unmeasured** | A small change to the primaries that should fit well; ART's channel mixer is modelled on it |
| Contrast | 104 | **Fairly close** | Fitted S-curve around a photo-dependent pivot |
| Highlights / Shadows | ~536 | **Approximate** | Edge-aware local operator, worst at −100/+100, which Cal used often |
| HSL (8 bands × 3) | 95–503 each | **Approximate** | Band shapes and colour space unpublished; fit per band from test renders |
| Saturation / Vibrance | 444 / 60 | **Approximate** | Fitted |
| Clarity / Texture / Dehaze | 335 / 10 / 15 | **Approximate** | ~1.8–2.6 ΔE00 at best measured |
| Split toning | ~12 | **Approximate** | darktable's is fitted; no `ColorGrade*` use found |
| Grain | 503 | **Same look, never identical** | Stochastic |
| Post-crop vignette | 7 | **Approximate** | darktable has a fit |
| Sharpening / noise reduction | 1,082 / 24 | **Intent only** | Proprietary; low visual stakes at Immich viewing sizes |
| Local adjustments | 44 files | **Shapes exact, look approximate** | Brushes, gradients and radials are stored geometry; their sliders inherit the gaps above; 1 AI-era mask group |
| "Adobe Adaptive (beta)" | 1 | **No** | AI-driven look |

## What Cal's sidecars actually use

Surveyed read-only on kata, 3 December 2026: every `*.xmp` under `/mnt/tjuta/Photos`
(excluding `#recycle`), 3,416 files, parsed with Python's XML parser and compared
against Camera Raw's defaults for raws by a throwaway script piped to `ssh kata python3 -`.

- **Two thirds were never developed.** 2,275 sidecars carry metadata only: no
  `crs:HasSettings`, no process version. 1,141 have develop settings.
- **Sidecars by raw:** 3,273 NEF, 118 CR2, 24 RW2. None for DNG. Developed files by camera: Nikon D3200 1,033, Canon EOS 1100D 76, Panasonic GH5 16, Nikon D40 15.
- **Years:** almost all from 2015–2018 (3,390 files); 26 from 2021–2025. Developed
  files: 2016 818, 2015 139, 2018 97, 2017 69, 2021–25 20.
- **Process versions:** 1,113 PV2012 (`6.7`), 11 PV `11.0`, 17 PV `15.4`. No
  PV2003 or PV2010, so the 2012-era sliders are the only basic panel to handle.
- **Camera profiles:** 780 Adobe Standard, 11 "ACR 4.4", 2 Embedded, and 347 on
  third-party film-emulation profiles (317 "Kodak Gold 100 - N", 15 "Fuji Astia 100F
  - N", 10 "TRI-X⁺¹ - N", and a few more), with matching tone-curve presets ("Gold 100
  +++" and similar, 102 files). 7 sidecars name a profile Lightroom reported missing.
  These are third-party DCPs, not Adobe's, and are not installed on Cal's Mac.
- **Look:** 24 "Adobe Color" (the PV2012+ default look), 1 "Adobe Adaptive (beta)"
  (AI-driven, cannot be reproduced), the rest empty.
- **Non-default settings, by number of developed files (out of 1,141):**

| Group | Files | Notes |
|---|---|---|
| Sharpening | 1,082 | Mostly `Sharpness` 25 or 0 (default 40) |
| Lens profile on | 599 | Adobe LCPs: Nikon 55-200 (439), Nikon 18-55 (78), Canon 18-55 (75), others |
| Highlights / Shadows / Blacks / Whites | 480–536 | Common values: Highlights −50, −100; Shadows +30, +100 |
| Point curves | 514 (luma), 486–502 (R, G, B) | Mostly from the film presets |
| HSL (24 sliders) | 95–503 each | Heavily used; most from presets |
| Grain | 503 | Amounts 15–71 |
| Saturation | 444 | Mostly small negatives (−3 to −15) |
| Calibration (red/green/blue primaries, shadow tint) | 353–403 | From the film presets |
| Exposure | 355 | |
| Clarity | 335 | Mostly −10 or −5 (preset) or around +30 |
| Parametric curve | 452 (splits), 40–58 (sliders) | |
| Upright / perspective | 123 | `UprightTransform_N` matrices are stored in the sidecar |
| Crop | 110 | 4 with an angle |
| Contrast | 104 | |
| White balance changed | 78 | 77 Custom, 1 Auto |
| Vibrance | 60 | |
| Colour noise reduction | 24 | Luminance NR 11 |
| Dehaze | 15 | |
| Split toning | 8–12 | No `ColorGrade*` midtone/global use found |
| Black and white | 12 | With grey mixer |
| Texture | 10 | |
| Post-crop vignette | 7 | |
| Transverse CA, defringe, manual distortion | ≤3 each | |

- **Local adjustments are rare:** 44 files (23 from 2015, 13 from 2016). 25 brush
  strokes in 18 files, 16 radial and 8 linear gradients, 8 corrections in the newer
  mask groups (4 files, 2024). Settings used in them: exposure, shadows, contrast,
  temperature, highlights, saturation, whites, blacks, clarity. 6 use a range mask.
- **Edits come in two kinds.** 604 developed files change five fields or fewer
  (typically sharpening and a lens profile). 504 change more than 20, nearly all from
  a film preset that sets the profile, curves, HSL, calibration and grain together.
  Only 35 sit between.

## Who imports or emulates `crs:` settings

The full field list is ExifTool's [crs table](https://exiftool.org/TagNames/XMP.html#crs), with
265 top-level tags.

### darktable
- **Importer:** [`src/develop/lightroom.c`](https://github.com/darktable-org/darktable/blob/7c5da0fe20f5c0df6e859b660c0af17fd345c13b/src/develop/lightroom.c#L854-L1385).
- **What it maps:**
  - Crop, angle and orientation go to `crop`, `ashift` and `flip`.
  - `Exposure2012` is added to darktable's default exposure.
  - `Blacks2012` maps through a 5-point table to the exposure black level ([L374](https://github.com/darktable-org/darktable/blob/7c5da0fe20f5c0df6e859b660c0af17fd345c13b/src/develop/lightroom.c#L374-L380)).
  - `Clarity2012` becomes local contrast (±100 → ±0.65 detail).
  - The point curve plus parametric curve become an L-channel `tonecurve` ([L441](https://github.com/darktable-org/darktable/blob/7c5da0fe20f5c0df6e859b660c0af17fd345c13b/src/develop/lightroom.c#L441-L470)).
  - HSL becomes `colorzones` with a linear `0.5 + v/200` mapping ([L972–1115](https://github.com/darktable-org/darktable/blob/7c5da0fe20f5c0df6e859b660c0af17fd345c13b/src/develop/lightroom.c#L972-L1115)).
  - Split toning and post-crop vignette use parameters "fitted to Lightroom's renders" ([L379–431](https://github.com/darktable-org/darktable/blob/7c5da0fe20f5c0df6e859b660c0af17fd345c13b/src/develop/lightroom.c#L379-L431)).
  - Grain goes to `grain`, and `RetouchAreas` to `retouch`.
- **What it ignores:** Contrast, Highlights, Shadows, Whites, white balance, Vibrance,
  Saturation, Texture, Dehaze, colour grading, R/G/B curves, calibration, sharpening, noise
  reduction, lens corrections, camera profile and look, and every gradient, brush and mask.
- **Its own verdict:** "the import process will never give identical results"
  ([manual](https://github.com/darktable-org/dtdocs/blob/master/content/overview/sidecar-files/sidecar-import.md)).
- **Version:** the fitted vignette, the combined curve and `RetouchAreas` are newer than release
  5.6.2. Ansel carries the older importer.

### RawTherapee and ART
- **No `crs:` develop import in either.** No source file names `Exposure2012` or similar. Their XMP
  use is rating and label (RawTherapee), or ART's own `.arp` data.
- **Both render Adobe's input side well:**
  - Full DCP support: HueSatMap "ported from Adobe's reference implementation" ([`dcp.cc` L2016](https://github.com/RawTherapee/RawTherapee/blob/ed85e6628fdc7a7ef305cb8c32c7075f70111abf/rtengine/dcp.cc#L2016)), plus LookTable, ProfileToneCurve and BaselineExposureOffset.
  - The ACR default curve when a DCP has none ([L1318](https://github.com/RawTherapee/RawTherapee/blob/ed85e6628fdc7a7ef305cb8c32c7075f70111abf/rtengine/dcp.cc#L1318-L1330)).
  - A Lightroom-style parametric curve ([`diagonalcurves.cc` L432](https://github.com/RawTherapee/RawTherapee/blob/ed85e6628fdc7a7ef305cb8c32c7075f70111abf/rtengine/diagonalcurves.cc#L432-L458)).
  - An Adobe LCP reader for distortion, vignetting and CA ([`lcp.cc` L249](https://github.com/RawTherapee/RawTherapee/blob/ed85e6628fdc7a7ef305cb8c32c7075f70111abf/rtengine/lcp.cc#L249)).
- **What they ship:** neither bundles Adobe DCPs; theirs are CC0, public domain or third-party.

### Newer projects aimed at Lightroom parity
- **RAWmakase** (MIT): the most rigorous.
  - It renders raws with the user's own Adobe profiles and reproduces PV2012 sliders by
    measurement against Camera Raw TIFFs.
  - Its harness results are in [camera-parity.md](https://github.com/pch/rawmakase/blob/ff762ef0a34fa198c6609dd073a71695ee27159d/docs/camera-parity.md), [scene-tone-stage.md](https://github.com/pch/rawmakase/blob/ff762ef0a34fa198c6609dd073a71695ee27159d/docs/scene-tone-stage.md) and [tone-controls.md](https://github.com/pch/rawmakase/blob/ff762ef0a34fa198c6609dd073a71695ee27159d/docs/tone-controls.md).
  - Its own disclaimer: "Adobe's tone processing remains proprietary and this implementation is
    an approximation."
- **LightCraft** (Apache-2.0): [`crs.rs`](https://github.com/storytold/lightcraft/blob/10b363c536e9966c9cfe870a9922748d1e959f57/crates/engine/src/crs.rs) and a mask importer.
  - It calls the result "a best-effort approximation of the look, not a pixel match".
  - Its [raw-parity.md](https://github.com/storytold/lightcraft/blob/10b363c536e9966c9cfe870a9922748d1e959f57/docs/raw-parity.md) reports ΔE00 8.3 against Lightroom on one camera.
- **RapidRAW** (AGPL): converts Lightroom presets to its own sliders ([`preset_converter.rs`](https://github.com/CyberTimon/RapidRAW/blob/38903c114ae2f5fbea81e8a4a8b6b51919af3291/src-tauri/src/library/preset_converter.rs)).
- **Nothing found:** digiKam, vkdt, Filmulator, LightZone and LibRaw. digiKam bundles the DNG SDK
  only to write DNGs.

## What is public of Adobe's maths

### Public as Adobe's own code
These are in the [DNG specification and SDK](https://helpx.adobe.com/camera-raw/digital-negative.html).
- **White balance temperature/tint ↔ xy.** `dng_temperature.cpp` holds a Robertson-style
  isotemperature table and `kTintScale = -3000`. RAWmakase adds a per-camera calibration derived
  from the white-balance presets inside the raw.
- **DCP camera profiles.** Forward and colour matrices, HueSatMap, LookTable, ProfileToneCurve,
  BaselineExposureOffset and, from DNG 1.7, RGBTables. `dng_render.cpp` and `dng_reference.cpp`
  render all of them.
- **v2 profiles and looks.** "Adobe Color" is Adobe Standard plus a `crs:LookTable` digest, a
  `crs:Table_<MD5>` blob and point curves. Creative looks use `crs:RGBTable`. The blobs are text
  over zlib, decoded by `dng_big_table.cpp`.
- **Lens profiles.** The LCP model covers perspective, fisheye, vignette and lateral CA.
  RawTherapee implements it and notes a bug in Adobe's paper ([`lcp.cc` L118](https://github.com/RawTherapee/RawTherapee/blob/ed85e6628fdc7a7ef305cb8c32c7075f70111abf/rtengine/lcp.cc#L118)).
  The DNG `WarpRectilinear` opcode is in the SDK.
- **`dng_render` is not a Camera Raw render.** It applies white balance, profile, exposure, a
  default shadow lift, and the profile curve or the old ACR3 default curve. It reads no `crs:`
  develop settings. It is a correct base to build on, not a PV2012 renderer.

### Not published
- **The sliders:** Exposure2012, Contrast, Highlights, Shadows, Whites, Blacks, Clarity, Texture,
  Dehaze, Vibrance, Saturation, HSL, colour grading, sharpening and noise reduction.
  - Adobe has said only that PV2012 brought "a new tone-mapping method for highlights and
    shadows" ([Adobe blog, 2013](https://blog.adobe.com/en/publish/2013/07/12/principal-scientist-and-mad-man-eric-chan-discusses-his-role-in-improving-photoshop)).
- **What RAWmakase infers by measurement** (not from Adobe):
  - Highlights, Shadows, Whites, Blacks, Clarity and Dehaze act on linear scene values **before**
    the profile's look table and tone curve. Highlights and Shadows behave like edge-aware local
    gains.
  - Contrast and the point curves come after, applied to RGB in ProPhoto in the DNG "RGBTone"
    manner.
  - That order matters for Fotufilm's single fixed pipeline (see below).

### Licences
- **DNG SDK:** Adobe's own licence, royalty-free use, modification and redistribution with
  notices kept ([AOSP copy](https://android.googlesource.com/platform/external/dng_sdk/+/b76282adc88bc87cc28ce629f45c9051efd95e53/LICENSE)).
  KDE ships it in GPL digiKam. Porting its temperature, DCP and big-table code into an AGPL fork
  for private use is fine.
- **Adobe Standard DCPs:** no standalone licence file ships with Camera Raw's 3,927 DCPs. Their
  `ProfileEmbedPolicy` is "Allow Copying" (Adobe Standard) or "Embed if Used" (Camera Matching).
  The DNG spec adds that such a profile "may not be used to process non-DNG files".
  - So rendering Cal's NEF/CR2/RW2 with them goes against Adobe's stated policy.
  - Bundling them in an image is worse.
  - RAWmakase reads them from the user's own Adobe install at run time
    ([lightroom-profiles.md](https://github.com/pch/rawmakase/blob/ff762ef0a34fa198c6609dd073a71695ee27159d/docs/lightroom-profiles.md)).
  - Cal's Mac has Camera Raw installed, with Adobe Standard DCPs for all four of Cal's cameras, so
    that route is open for a private, single-user fork. The Camera Raw EULA itself was not read.
- **Adobe LCPs:** no Adobe wording found. Community practice (lensfun, digiKam) is to use the
  user's own copies and not redistribute them.

## What this means for the map

- **Import splits into two layers:**
  - Layer one is exact or near-exact, built from public code: white balance, DCP, look table,
    exposure, whites/blacks, curves, calibration, crop, Upright, lens.
  - Layer two is fitted: highlights/shadows, HSL, saturation/vibrance, clarity, grain, split
    toning.
  - Sharpening and noise reduction can map to Fotufilm's own equivalents.
- **Fitting needs ground truth, and Cal has it:** Camera Raw on the Mac can export TIFFs of the
  same raws with single-slider sweeps. RAWmakase's harness is MIT and its findings can be reused.
- **The pipeline order is fixed by Adobe's order.** Scene-referred tone controls come before
  the profile look and tone curve, and point curves after. Fotufilm's "one pipeline in a fixed
  order" can host Lightroom controls only if that order fits.
- **The film-profile edits (347 files) are blocked on finding the DCPs**, probably from an old
  Lightroom profile folder or the preset pack's installer. Without them, about a third of Cal's
  edited photos lose their main colour.
- **Masks are not worth much effort for import:** 44 files, mostly 2015–16. The geometry can be
  carried and the result left approximate.

## Not verified
- The Camera Raw / DNG Converter EULA wording on DCP and LCP redistribution.
- How a look's `Amount` scales its RGB tables.
- Error figures for calibration, HSL and the parametric curve: no project publishes them.
- GitHub code search coverage for digiKam, vkdt, Filmulator and LightZone. These are "not found",
  not proven absent.
- Which preset pack the film profiles come from, and whether its DCPs still exist on any of Cal's
  machines.
