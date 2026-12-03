# Raw and JPEG input processing on the LibRaw path

Research for issue #6. The question: is Fotufilm's input processing *correct* on the portable
path used on Android and Linux? Matching raw output to JPEG output is not the goal. The target
device is a Pixel 10, so phone DNGs get most attention.

## Answer

The scene-referred design is sound. The engine develops raw as linear camera RGB with no tone
curve or auto-brightness, keeps headroom, applies the DNG colour model itself, and reads JPEGs
through their ICC profile with no inverse tone curve. darktable and RawTherapee make the same
choices. For **Pixel DNGs**, though, three inputs are lost, and each one visibly changes the image:

1. **The as-shot white balance is lost.** Pixel DNGs record their white as `AsShotWhiteXY`, not
   `AsShotNeutral`. LibRaw 0.22.2 parses that tag and discards it, so `cam_mul` stays empty. With
   `use_camera_wb = 1`, LibRaw then falls back to **automatic grey-world balance**. The DNG colour
   path (`dngColour`) needs `cam_mul`, so it gives up and the single-matrix fallback runs instead.
   The as-shot temperature that the editor and profile correction rely on is never reported.
2. **The lens-shading gain maps (OpcodeList2) are never applied.** On a Pixel 8 Pro sample the
   gains reach 3.2–4.2× in the corners (about 1.7–2.1 EV), and they differ per CFA channel. Corners
   come out roughly two stops dark with a colour cast. LibRaw does not apply GainMap opcodes
   without the Adobe DNG SDK, and the engine does not either.
3. **The distortion correction (OpcodeList3 WarpRectilinear) is not used on native hosts.** The
   parser that exists today would also refuse the Pixel's opcode: its optical centre is 0.00126
   off the middle, and the tolerance is 0.001.

There are smaller problems. ForwardMatrix is ignored. The highlight blend and AHD demosaic date
from dcraw. The integer pipeline clips negative shadow noise. Pixel Ultra HDR JPEGs read as SDR
only (the Mac expands them). On non-Pixel files, the per-camera "profile correction" counts the
illuminant twice for DNGs. The ranked changes are at the end.

## How the portable path develops a raw

`ffc_decode_raw` / `decodeRaw` in `Sources/CFotufilmCodecs/RawDecode.cpp`:

| Step | Setting | Where |
|---|---|---|
| Colour out of LibRaw | `output_color = 0` (camera RGB), 16-bit, linear gamma | RawDecode.cpp:241-244 |
| Brightness | `no_auto_bright = 1`, `adjust_maximum_thr = 0` | :245-246 |
| White balance | `use_camera_wb = 1` (0 for scan exposures), `use_auto_wb = 0` | :248-249 |
| Highlights | `highlight = 2` (blend) for scenes, `1` (unclip) for scans | :253 |
| Demosaic | `user_qual = 3` (AHD Bayer, 3-pass X-Trans) | :254 |
| Half size | only at ≤ ¼ of the native long edge | :258-259 |
| DNG colour | own implementation of the DNG two-illuminant model → Rec.2020 | :120-182, :294-295 |
| Other colour | LibRaw `rgb_cam` (single Adobe-style matrix, sRGB) → Rec.2020 | :297-305 |
| Exposure | `2^BaselineExposure` for DNG scenes only | :307-311 |
| Scale | undo LibRaw's green multiplier in float, keep headroom | :312-319 |
| Crop | DNG DefaultCrop, else maker inset crop | :321-331 |

On Android, `PortableImageDecoder.working` decodes at a 2560 px long edge and then applies
`CameraProfileCorrection` (`Sources/FotufilmHost/HostCodecs+Portable.swift:162-197`).

The design points are correct:

- **Highlight headroom is kept.** With `highlight ≠ 0`, LibRaw normalises the multipliers by the
  *largest* one, so no channel exceeds 65535 before blending
  (`postprocessing_utils_dcrdefs.cpp:200-210` in LibRaw 0.22.2). The engine divides that
  normalisation back out in float (RawDecode.cpp:312-315).
- **The DNG colour model follows the spec.** It uses ColorMatrix × CameraCalibration ×
  AnalogBalance, blends them on inverse CCT, and finds the white iteratively, as DNG 1.7.1 §6
  (pp. 100-102) describes. It then adapts to D65 with Bradford, the spec's recommended adaptation.
  The fixed-point loop is RawDecode.cpp:154-168.
- **BaselineExposure is applied.** darktable only gains this in 5.8, and RawTherapee applies it
  only to float DNGs (see the comparison below).
- **No tone curve, auto-brightness or sharpening is applied**, which is what a scene-referred
  pipeline wants.

## Findings on the Pixel DNG

No Pixel 10 DNG was available. I used the newest Pixel DNG on raw.pixls.us,
`Google/Pixel 8 Pro/PXL_20240415_103400204.RAW-02.ORIGINAL.dng` (CC0, written by HDR+ 1.0, DNG
1.6). Pixel 10 companion JPEGs on hand are also written by HDR+ 1.0, so the DNG writer is very
likely the same family. **Confirm on a real Pixel 10 file** with
`exiftool -a -G1 -s file.dng | grep -E 'AsShot|Opcode|ForwardMatrix|Illuminant'`.

Tags of interest (`exiftool -a -G1`):

- `AsShotWhiteXY 0.322046 0.326646`, with **no `AsShotNeutral`**.
- `ColorMatrix1/2/3`, `ForwardMatrix1/2/3`, `CameraCalibration1/2/3`.
  `CalibrationIlluminant1 = A`, `2 = D65`, `3 = Other` (with `IlluminantData3`).
- `BaselineExposure 0.55`, `LinearResponseLimit 1`, `DefaultBlackRender None`.
- `ProfileName "Google Embedded Camera Profile"`, with `ProfileToneCurve` and `ProfileLookTable`
  (72×64×32, sRGB encoding).
- Raw SubIFD: 8160×6144 lossless-JPEG CFA, RGGB. `BlackLevel` is fractional per 2×2 site
  (~1024.1), `WhiteLevel 16368`, `DefaultCrop 8,8 8144×6128`.
- `OpcodeList2: GainMap ×4`, `OpcodeList3: WarpRectilinear`, and a 3 MB `ProfileGainTableMap`.

### 1. As-shot white is lost (high impact, confirmed)

I built LibRaw 0.22.2 and opened the file with the engine's settings. It reports:

```
cam_mul 0 1 0 0        asshotneutral 0 0 0
pre_mul(after) 1 0.502553 0.675371   (auto white balance)
```

- LibRaw reads `AsShotWhiteXY` into a local array in `parse_tiff_ifd` (`src/metadata/tiff.cpp:1514-1518`).
  Only the legacy `use_cm` path ever multiplies that array into `cam_xyz` (`:1759-1760`). The
  modern DNG path has the comment "add AsShotXY later" (`src/metadata/identify.cpp:1424`).
  `cam_mul` comes only from `AsShotNeutral` (`identify.cpp:1541-1551`).
- When `cam_mul[0] ≤ 0.00001` and `use_camera_wb` is set, `scale_colors` runs **grey-world auto
  white balance** unless `LIBRAW_RAWOPTIONS_CAMERAWB_FALLBACK_TO_DAYLIGHT` is set
  (`postprocessing_utils_dcrdefs.cpp:123-158`).
- In the engine, `dngColour` returns false at RawDecode.cpp:142, and `asShotWhite` returns at :62.
  So `as_shot_kelvin`, `as_shot_x` and `as_shot_y` stay 0. `PortableCodecs.decoded` then gets
  `sceneKelvin = nil` (HostCodecs+Portable.swift:75), and the white and camera-matrix fields are
  empty.
- On this file, the multipliers that the DNG maths derives from `AsShotWhiteXY` are R/G 2.006 and
  B/G 1.418 (CCT ≈ 6020 K). Grey-world gave 1.990 and 1.344, so blue is 5% short and the image has
  a mild yellow cast. Grey-world is scene-dependent: a sunset, foliage or a coloured wall will be
  balanced away.

**Fix:** when a DNG has `AsShotWhiteXY` and no `AsShotNeutral`, compute the camera neutral the
spec's way and seed the white balance with it. The neutral is `XYZtoCamera(T) · XYZ(x,y)`,
iterated on the temperature like the existing loop. Pass `1/neutral` as LibRaw's `user_mul`, or
set `cam_mul` between `open_buffer` and `dcraw_process`, and feed the same neutral to `dngColour`.
Add `CAMERAWB_FALLBACK_TO_DAYLIGHT` as well, so a file with no white at all fails predictably
rather than by grey-world. Add an `AsShotWhiteXY` fixture to `tools/generate-raw-codec-fixtures.mjs`,
which only covers `AsShotNeutral` today.

### 2. Lens-shading gain maps are not applied (high impact, confirmed)

I decoded the four GainMap opcodes (ID 9, one per CFA site, 30×40 grid each) from the sample:

| CFA site | centre gain | max (corner) gain |
|---|---|---|
| R | 1.013 | 4.219 (2.08 EV) |
| G₁ | 1.017 | 3.459 |
| G₂ | 1.018 | 3.458 |
| B | 1.015 | 3.190 (1.67 EV) |

- DNG 1.7.1 says OpcodeList2 is applied "just after" linearisation, before demosaic (p. 58).
  GainMap multiplies the area by a bilinearly interpolated map (p. 115).
- LibRaw stores the raw opcode bytes in `imgdata.color.dng_levels.rawopcodes[0..2]` but applies none
  of them without the DNG SDK, except PolynomialMap on lossy DNGs (`src/decoders/dng.cpp:197-230`).
  Its own Changelog for 0.22 says the same. The Android build defines no `USE_DNGSDK`
  (`tools/build-android-codecs.sh:163`).
- Android's own `DngCreator` writes this shading map as GainMap opcodes in OpcodeList2, every one
  flagged *Optional* (AOSP `android_hardware_camera2_DngCreator.cpp` ≈ lines 1930-2027;
  `DngUtils.cpp:308,397,448`). Optional means a reader may skip it. But the sensor data has never
  been shading-corrected, so skipping it is wrong for a finished picture.
- The result: corners about 2 EV dark, and red falls off more than blue, which leaves a cyan/green
  tint towards the edges. The film model then develops that as real scene light. The R/B
  imbalance also corrupts the grey-world estimate in finding 1.

**Fix:** after `unpack()` and before `dcraw_process()`, parse `rawopcodes[1]` and multiply
`imgdata.rawdata.raw_image` by the interpolated gain per CFA site. Do this after black
subtraction, or equivalently scale `(v − black)`, and clip at the white level. The format is
small: big-endian header, 10 uint32, 4 doubles, 1 uint32, then floats. The engine already has a
TIFF/opcode walker in `Sources/FotufilmCore/DNGOpcodes.swift`, though that is Swift, while this
step belongs in C++ before demosaic. Honour Top/Left/Bottom/Right, Plane, RowPitch and ColPitch,
and the map origin and spacing relative to the image. The alternative is to build LibRaw with the
Adobe DNG SDK and `LIBRAW_RAWOPTIONS_DNG_STAGE2_IFPRESENT`. That adds a large dependency (and a
licence review) for one opcode.

### 3. Distortion: WarpRectilinear is not used on native hosts (medium, confirmed)

- The Pixel's OpcodeList3 has one plane, `kr = 0.98971, 0.02857, −0.05583, 0.03775`, zero
  tangential terms, and centre (0.50089, 0.49874).
- `DNGOpcodes.read` understands WarpRectilinear and FixVignetteRadial, but only the web editor
  sends it the bytes (`WebLensRequest.embeddedTIFF`, `Sources/FotufilmEditModel/WebLensRequest.swift:49`).
  The native host's `lensPlan` never sets `embeddedTIFF` (`Sources/FotufilmHost/HostService.swift:1250-1267`),
  so Android only gets a lens correction if the catalogue matches.
- Even if it were wired up, `centreTolerance = 0.001` (DNGOpcodes.swift:108, checked at :131) would
  refuse this file, because cy is 0.00126 from the middle. A radial warp about a centre 1.3‰ off is
  better approximated by the centred warp than not applied. Alternatively, support an off-centre
  origin in the resampling table.

**Fix:** pass the DNG's opcode/crop tags into `lensPlan` on native hosts, and relax the centre
tolerance or support the offset. Low effort.

### 4. ForwardMatrix and the third illuminant are ignored (low–medium)

- `dngColour` uses only ColorMatrix, CameraCalibration and AnalogBalance (RawDecode.cpp:130-139).
  DNG 1.7.1 p. 102 *recommends* the ForwardMatrix method whenever ForwardMatrix tags are present:
  `CameraToXYZ_D50 = FM · D · (AB·CC)⁻¹`, where `D = diag(ReferenceNeutral)⁻¹`. LibRaw parses the
  forward matrices into `dng_color[i].forwardmatrix` but does not use them.
- For the Pixel 8 Pro I compared the CM-inverse and FM methods on a handful of test colours,
  modelled through the CM:
  - at the D65 calibration: ΔE76 ≤ 0.3, which is negligible;
  - at tungsten: up to ΔE76 3.1 (yellows) and 1.7 (reds).

  This is a modest gain but a cheap one, since the matrices are already parsed.
- `CalibrationIlluminant3 = Other` with `IlluminantData3` (DNG 1.6) is not read, and LibRaw keeps
  only two calibration sets. The spec does not define three-way interpolation precisely (p. 100-101
  only says "interpolate … based on the white balance"), so two-illuminant interpolation is an
  acceptable fallback.
- Two minor points. CameraCalibration should be used only when `CameraCalibrationSignature` matches
  `ProfileCalibrationSignature` (p. 100); the engine uses it whenever its diagonal is positive
  (:126-129). Temperatures come from McCamy's formula, not a Robertson-style xy→CCT; within
  2000–10000 K the difference is small.

### 5. Profile look data: correct to skip

The Pixel profile carries `ProfileToneCurve`, `ProfileLookTable` and a `ProfileGainTableMap`.
These are Google's rendering intent: a tone curve, a look, and a local tone map. DNG 1.7.1 makes
the gain table map optional (p. 133) and applies it after BaselineExposure and the opcodes
(pp. 71-72). The look table comes after exposure and before the tone curve (p. 57). A film
simulation supplies its own look and tone, so skipping all three is right for a scene-referred
input. darktable does not apply them by default either. RawTherapee's default raw profile does turn
the look table on, but its tone curve comes from the profile, not the camera. This is also why a Fotufilm raw will never resemble the Pixel's
own JPEG, which is fine (out of scope per #1).

## Findings on all raws

### 6. Highlight reconstruction is dcraw's blend (medium)

`highlight = 2` is dcraw's `blend_highlights` (LibRaw `postprocessing_aux.cpp:278-320`). It takes
luminance from the unclipped channels and scales chroma to the clipped version. Where a channel
has clipped it gives desaturated, sometimes magenta-tinged, highlights, and it does no spatial
inpainting. Modern scene-referred tools default to better methods (see the comparison below):
darktable uses inpaint opposed, and RawTherapee offers colour propagation and inpaint opposed.
LibRaw's own `highlight = 3..9` rebuild (`recover_highlights`) is slow and not much better.

HDR+ merges reduce clipping on Pixel files, but specular highlights and light sources still clip,
and the film model's shoulder makes those areas visible. **Fix:** implement inpaint-opposed in
float, after the gain map and before demosaic. It is about 200 lines in darktable, and BSD-style
re-implementations exist. Run `highlight = 1` (unclip) in LibRaw and reconstruct in the engine.

### 7. Demosaic: AHD (low–medium)

`user_qual = 3` is AHD. It has known maze and zipper artefacts on fine detail. LibRaw 0.22 also
offers DHT (11) and modified AHD (12) (libraw.org API notes). darktable defaults to RCD and
RawTherapee to AMaZE; neither is in LibRaw. At the 2560 px working edge on a 50 MP Pixel the
artefacts are averaged away, but they show at 1:1 and in full-size exports. **Fix:** switch to
DHT (11) and compare it on the four pixls.us samples that `test-raw-codec.sh --cameras` already
downloads.

### 8. Integer pipeline clips shadow noise (low)

`dcraw_process` works in `ushort`. Black subtraction clips negative noise to 0, which raises the
mean of deep shadows and slightly warms or greens near-black areas. darktable and RawTherapee keep
floats and negatives. The impact is small, and the HDR+ merge keeps Pixel noise low.

### 9. Profile correction counts the illuminant twice on DNGs (low for the Pixel, real elsewhere)

`CameraProfileCorrection.resolve` returns `M_spectral(cct) · M_spectral(6504 K)⁻¹`
(`Sources/FotufilmCore/CameraSpectralProfile.swift:334-353`). The Android decoder multiplies it
onto every raw from a camera in the rawtoaces set (HostCodecs+Portable.swift:189-197). For
non-DNG files, LibRaw's `rgb_cam` is a single D65 matrix, so adding the illuminant dependence is
reasonable. For DNGs, `dngColour` has *already* blended ColorMatrix1/2 by the same CCT. So the
illuminant correction is applied twice. The Mac path (`SceneImage.swift:94-96`) does the same on
top of Core Image, which also interpolates.

No Google camera is in `Sources/FotufilmCore/CameraProfiles`, and the as-shot kelvin is nil
anyway (finding 1). So **today this does nothing on the Pixel**, but it will once finding 1 is
fixed if a Pixel profile is ever added. **Fix:** skip the correction when `dngColour` succeeded,
or report that to the host.

### 10. The scan-exposure DNG path unbalances with the wrong neutral (plausible bug, scan only)

With `FFC_DECODE_EXPOSURE`, `use_camera_wb = 0`, so LibRaw balances by its daylight `pre_mul`.
`dngColour` still "unbalances" with `cam_mul` (the as-shot neutral) at RawDecode.cpp:141-144 and
:174. That leaves a residual `as-shot / daylight` balance in a DNG light-source exposure. Non-DNG
files are unaffected. It is outside the photo workflow; noted for the negative-scan owner.

## JPEG input

`decodeJPEG` (`Sources/CFotufilmCodecs/DecodeJPEG.cpp:34-93`) reads 8-bit RGB, the embedded ICC
profile and Exif. `SceneConverter` (`Sources/CFotufilmCodecs/Colour.cpp:198-269`) converts through
lcms2 to linear Rec.2020, with an untagged file treated as sRGB (:66-76).

- **Correct.** The JPEG is linearised by its profile's TRC only, with no inverse tone curve. That
  is what darktable and RawTherapee do with display-referred input (see the comparison below). An
  inverse of HDR+'s local tone mapping is not recoverable anyway.
- **Pixel 10 JPEGs** (checked on the user's own `PXL_…RAW-01.jpg`, `Model: Pixel 10`, HDR+ 1.0):
  - embedded **sRGB IEC61966-2.1 ICC v4**, which is handled;
  - Exif `ColorSpace sRGB`;
  - **Ultra HDR**: MPF secondary image, `hdrgm:Version 1.0`, `GainMapMax = HDRCapacityMax = 1.65`
    (log₂, i.e. ×3.1 headroom).
- **Ultra HDR gain map ignored (medium).** The portable codecs read only the SDR base
  (HostCodecs+Portable.swift:13-14: "HDR gain maps and PQ/HLG files read as SDR"). The Mac
  decodes the same file with `expandToHDR` and declares its content headroom
  (`Sources/FotufilmImaging/SceneImage.swift:101-125`). On Android, every Pixel JPEG highlight
  stops at 1.0, while the Mac sees up to 3.1×. The base image alone is a *valid* SDR reading. But
  the gain map holds real highlight information, which suits the film shoulder, and the Mac
  already uses it. **Fix:** decode the gain map with Google's `libultrahdr` (Apache-2.0). Apply it
  at the file's `HDRCapacityMax` to get linear HDR, and set `content_headroom`.
- **Rendering intent (nit).** The lcms2 transform uses `INTENT_PERCEPTUAL` (Colour.cpp:223-224).
  For matrix/TRC profiles such as sRGB and Display P3 this is the same as colorimetric. For LUT
  profiles it adds gamut compression that a scene-linear ingest should not have. Use relative
  colorimetric.
- **Untagged Adobe RGB (nit, not Pixel).** Untagged JPEGs with Exif `ColorSpace = Uncalibrated`
  and Interop `R03` are Adobe RGB under DCF, but they are read as sRGB.
- **8-bit only.** This matches the source. Film curves can stretch it into banding, but no JPEG
  has more to give.

## Comparison with darktable and RawTherapee

Current releases are darktable 5.6.2 (master is 5.8-dev) and RawTherapee 5.13. Every claim below
was checked in their source or release notes. Abbreviations used in the citations:

- **DT56**: https://github.com/darktable-org/darktable/blob/release-5.6.2/
- **DTM**: darktable master at `bca8212f`
- **RTM**: RawTherapee master at `ed85e662`

| Concern | Fotufilm (portable) | darktable | RawTherapee |
|---|---|---|---|
| Pipeline | Linear camera RGB → Rec.2020; film model does tone | Scene-referred default (sigmoid); exposure +0.7 EV ([manual](https://docs.darktable.org/usermanual/development/en/preferences-settings/processing/)) | Default profile "Auto-Matched Curve – ISO Low" adds a tone curve |
| Raw matrix | Own DNG two-illuminant model; LibRaw single matrix otherwise | Embedded DNG ColorMatrix closest to D65, *no interpolation* in 5.6 ("FIXME interpolate"); master adds an optional ForwardMatrix profile with interpolation (DT56 `src/common/exif.cc`, `src/iop/colorin.c`; DTM RELEASE_NOTES) | DCP code reads ForwardMatrix1/2 and interpolates dual illuminants (RTM `rtengine/dcp.cc` ~L1163, L1338); default input "Auto-matched camera profile" |
| Look / tone in profile | Not applied | Not applied by default; master offers an optional "DNG embedded look" | LookTable *off* in parameter defaults, *on* in the default raw profile; ProfileToneCurve off; BaselineExposureOffset on (RTM `procparams.cc`) |
| As-shot white | From `cam_mul` (lost for `AsShotWhiteXY`, finding 1) | Reads rawspeed's white balance coefficients | Reads camera white balance |
| Baseline exposure | Applied for DNG scenes | Exif exposure bias only in 5.6; DNG BaselineExposure + Offset added in master/5.8 "for smartphone DNGs" (DTM `src/iop/exposure.c`) | Applied only to floating-point DNGs (RTM `rtengine/rawimage.cc` ~L1026) |
| Highlights | dcraw blend | **Inpaint opposed** default since 4.2 ([release-4.2.0](https://github.com/darktable-org/darktable/releases/tag/release-4.2.0)); segmentation, guided laplacians, clip | Inpaint opposed (`Coloropp`) since 5.10, on in the default raw profile; also colour propagation, blend, luminance, CIELab |
| Demosaic | AHD | RCD (Bayer), Markesteijn 1-pass (X-Trans) (DTM `src/iop/demosaic.c`) | AMaZE (Bayer), 3-pass (X-Trans) (RTM `rtengine/params/raw.cc` L72, L218) |
| DNG GainMap (lens shading) | **Not applied** | Applied by default since 4.0 when there are exactly 4 full-frame Bayer maps in OpcodeList2 (DT56 `src/iop/rawprepare.c` `_check_gain_maps`; [release-4.0.0](https://github.com/darktable-org/darktable/releases/tag/release-4.0.0)) | Flat field "From metadata" since 5.10, *off* by default, needs 4 Bayer maps (RTM `raw.cc` L290, `rawimagesource.cc` ~L8449) |
| DNG WarpRectilinear | Parsed for web only | Lens module "embedded metadata" since 4.4 (DT56 `src/common/dng_opcode.c`) | Lens correction from metadata since 5.11 (RTM `rtengine/lensmetadata.cc`) |
| CameraCalibration | Applied | Added in 4.8 "for some Google Pixel cameras" ([release-4.8.0](https://github.com/darktable-org/darktable/releases/tag/release-4.8.0)) | Via DCP |
| JPEG | ICC (or sRGB) → linear; no inverse curve; SDR base only | Embedded ICC or sRGB; no inverse curve; no Ultra HDR code (grep) | Embedded ICC or sRGB |

What the comparison shows:

- Fotufilm's DNG colour model is already *more* complete than darktable 5.6's: it interpolates
  between the two calibrations and applies CameraCalibration.
- Fotufilm falls short of both tools on gain maps and highlight reconstruction, and of darktable
  on demosaic.
- Both tools treat JPEGs the way Fotufilm does.
- darktable's 5.8 notes name "improved support for DNGs from smartphones": baseline exposure, the
  forward matrix and gain-map variants. That points at the same gaps this note finds.

## Recommended engine changes, ranked by impact

| # | Change | Impact | Effort | Where |
|---|---|---|---|---|
| 1 | Derive the camera neutral from `AsShotWhiteXY` when `AsShotNeutral` is absent; seed `user_mul` and `dngColour` with it; set `CAMERAWB_FALLBACK_TO_DAYLIGHT`; add a fixture | **High**: every Pixel DNG is auto-balanced today and reports no as-shot temperature | S | RawDecode.cpp:120-182, :248; `tools/generate-raw-codec-fixtures.mjs` |
| 2 | Apply OpcodeList2 GainMap to the mosaic between `unpack()` and `dcraw_process()` | **High**: ~2 EV corner falloff with a colour cast on every phone DNG | M | RawDecode.cpp:278-284 (new C++ helper) |
| 3 | Feed DNG WarpRectilinear to native `lensPlan`; tolerate or support a slightly off-centre optical centre | Medium: Pixel barrel distortion stays uncorrected | S | HostService.swift:1250-1267; DNGOpcodes.swift:108-132 |
| 4 | Decode Ultra HDR gain maps in JPEG (libultrahdr) and declare headroom, as the Mac does | Medium: Pixel JPEG highlights clip at 1.0 on Android | M | DecodeJPEG.cpp; Codecs.cpp:100 |
| 5 | Replace the `highlight = 2` blend with unclip + inpaint-opposed reconstruction in float | Medium: clipped highlights and lamps | M–L | RawDecode.cpp:253 and a new pass |
| 6 | Use ForwardMatrix when present (DNG §6 recommended method) | Low–medium: ≤ 0.3 ΔE at daylight, up to ~3 ΔE under tungsten on the Pixel 8 Pro | S | RawDecode.cpp:120-182 |
| 7 | Skip `CameraProfileCorrection` when the DNG's own two-illuminant colour was used | Low today, a correctness trap later | S | HostCodecs+Portable.swift:189-207; SceneImage.swift:94-96 |
| 8 | Try DHT (`user_qual = 11`) instead of AHD; compare on the pixls.us samples | Low–medium at 1:1 and on export | S | RawDecode.cpp:254 |
| 9 | Use the relative colorimetric intent for ICC input | Nit (LUT profiles only) | XS | Colour.cpp:223-224 |
| 10 | Unbalance with the multipliers actually applied in scan-exposure mode | Scan path only | XS | RawDecode.cpp:141-144, :174 |
| 11 | Float black subtraction (keep negatives), e.g. via `raw2image` + own scaling | Low | M | RawDecode.cpp |

Items 1 and 2 together make the biggest difference for the Pixel. Fix 2 before tuning anything
else, because the uncorrected corner shading also skews any automatic white estimate.

## Sources

- Adobe, *Digital Negative Specification 1.7.1.0* (Sept 2023),
  https://helpx.adobe.com/content/dam/help/en/photoshop/pdf/DNG_Spec_1_7_1_0.pdf. Pages cited:
  - p. 36 BaselineExposure; p. 51 ProfileToneCurve; p. 57 ProfileLookTable;
  - p. 58 opcode list stages; pp. 71-72 ProfileGainTableMap;
  - pp. 100-103 colour mapping, ForwardMatrix and three illuminants;
  - p. 105 opcode flags; pp. 106-107 WarpRectilinear; p. 115 GainMap; p. 133 gain-table map optional.
- LibRaw 0.22.2 source, https://www.libraw.org/data/LibRaw-0.22.2.tar.gz:
  - `src/metadata/tiff.cpp:1505-1518, 1700-1725, 1755-1771`;
  - `src/metadata/identify.cpp:1405-1430, 1532-1577`;
  - `src/postprocessing/postprocessing_utils_dcrdefs.cpp:118-210`;
  - `src/postprocessing/postprocessing_aux.cpp:278-320`;
  - `src/decoders/dng.cpp:188-232`;
  - `src/integration/dngsdk_glue.cpp:261-305`.
- LibRaw API notes, https://www.libraw.org/docs/API-datastruct-eng.html (`user_qual`,
  `highlight`, `use_camera_matrix`, DNG SDK raw options).
- AOSP `DngCreator`,
  https://android.googlesource.com/platform/frameworks/base/+/refs/heads/main/core/jni/android_hardware_camera2_DngCreator.cpp,
  and `DngUtils.cpp`,
  https://android.googlesource.com/platform/frameworks/av/+/refs/heads/main/media/img_utils/src/DngUtils.cpp.
- Sample: raw.pixls.us, `Google/Pixel 8 Pro/PXL_20240415_103400204.RAW-02.ORIGINAL.dng` (CC0).
- Ultra HDR: Android "Ultra HDR image format", https://developer.android.com/media/platform/hdr-image-format;
  `libultrahdr`, https://github.com/google/libultrahdr.
- darktable source: release-5.6.2 and master `bca8212f`, https://github.com/darktable-org/darktable,
  plus the release notes for 3.6.0, 4.0.0, 4.2.0, 4.4.0, 4.8.0 and 5.6.0, and the user manual at
  https://docs.darktable.org/usermanual/development/en/.
- RawTherapee source: master `ed85e662`, https://github.com/Beep6581/RawTherapee, plus
  RELEASE_NOTES.txt for 5.9, 5.10 and 5.11. RawPedia was unreachable when this was written.
