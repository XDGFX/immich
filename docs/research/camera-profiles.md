# Camera profiles: what Fotufilm has, what Adobe's files hold

Research for ticket #30 (the camera profile part of an edit). Checked on 5 Dec 2026 against
Fotufilm as imported (`engine/fotufilm`) and Camera Raw's folder on Cal's Mac
(`/Library/Application Support/Adobe/CameraRaw`, read only). No profile data is quoted here:
Adobe's files cannot be redistributed, so this note gives only their structure.

## What Fotufilm has

Nothing for DCPs. No file in `engine/fotufilm` reads a DCP, a HueSatMap or a LookTable.
`Sources/FotufilmCore/CameraProfiles/*.json` are Fotufilm's own spectral-sensitivity data, used by
`CameraProfileCorrection` (a 3×3 matrix per camera, interpolated by the as-shot temperature) on top
of LibRaw's matrix for raws that are not DNGs. That correction is what "Camera default" includes
today: the browser applies it while sampling (`raw-source.js`, `linear-sampler.js`), the Linux host
on the decoded scene (`HostCodecs+Portable.swift`).

How a raw reaches the scene today, on both hosts (`CFotufilmCodecs/RawDecode.cpp`, one source):
LibRaw white-balances camera RGB at the as-shot multipliers, highlights are rebuilt in float, and one
3×3 matrix (`ffc_image.camera_matrix`) takes it to linear Rec. 2020: the DNG's own two calibrations
(fix 6, ForwardMatrix when present), or LibRaw's single Adobe D65 matrix for other raws. The matrix
maps white-balanced (1, 1, 1) to Y = 1.

## Adobe Standard: a DCP per camera

`CameraProfiles/Adobe Standard/` holds 1,306 `.dcp` files. The DCP is a TIFF-like file with the
magic `IIRC` (all 1,306 little-endian) and one IFD of DNG profile tags. Tags found, with how many
files carry each:

| Tag | Name | Files |
|---|---|---|
| 0xC614 | UniqueCameraModel (the camera the profile is for) | 1,306 |
| 0xC6F8 | ProfileName | 1,306 |
| 0xC621, 0xC622 | ColorMatrix1, 2 | 1,306 |
| 0xC65A, 0xC65B | CalibrationIlluminant1, 2 (17 = Standard A, 21 = D65 in the ones looked at) | 1,306 |
| 0xC714, 0xC715 | ForwardMatrix1, 2 | 1,300 |
| 0xC6F9, 0xC6FA, 0xC6FB | ProfileHueSatMapDims, Data1, Data2 | 989, 989, 985 |
| 0xC725, 0xC726 | ProfileLookTableDims, Data | 1,301 |
| 0xC6FC | ProfileToneCurve | 56 |
| 0xC7A4 | ProfileLookTableEncoding | 7 |
| 0xC7A5 | BaselineExposureOffset | 5 |
| 0xC7A6 | DefaultBlackRender | 7 |
| 0xC6F4, 0xC6FD, 0xC6FE | calibration signature, embed policy, copyright | most |

ProfileName is "Adobe Standard" in 1,263 files, "Adobe Standard v2" in 10 and "Camera Default"
in 33 (phones). A camera can have both "Adobe Standard" and "Adobe Standard v2"; Lightroom lists
them as two profiles, and `crs:CameraProfile="Adobe Standard"` names the first. The file name is
not reliable (`Pixel 2-Google-google Adobe Standard.dcp`), so a profile is found by its
UniqueCameraModel and ProfileName tags.

HueSatMap dimensions are 90×30×1 in 960 files (2.5-dimensional: hue and saturation only), a few
others 8×2, 90×25, 36×10, 180×8 or 18×6. The LookTable is 36×8×16 in 1,300 files (3-dimensional:
it depends on value). No file has ProfileHueSatMapEncoding, so HueSatMaps are linear.

The three fixture cameras with an Adobe Standard DCP on this Mac are the Canon EOS 1100D, Nikon
D3200 and Panasonic DC-GH5. There is none for the Pixel 10 or the DJI MC211, so those report no
profiles. Across the library, LibRaw names every raw camera that has one exactly as its DCP does
(the contract's "Which cameras have profiles" lists them). Adobe's camera model names match LibRaw's normalised make and model ("Nikon D3200",
"Canon EOS 1100D", "Panasonic DC-GH5"), and a DNG's UniqueCameraModel tag (as the DNG
specification matches a profile).

## Adobe Color: a look over Adobe Standard

Adobe Color is **not a DCP**. It is
`Settings/Adobe/Profiles/Adobe Raw/Adobe Color.xmp` (beside Adobe Landscape, Monochrome, Neutral,
Portrait and Vivid), one file for every camera:

- `crs:PresetType="Look"`, `crs:CameraModelRestriction=""` (any camera),
  `crs:CameraProfile="Adobe Standard"`: it is drawn over the camera's Adobe Standard DCP, so a
  camera has Adobe Color exactly when it has Adobe Standard.
- `crs:LookTable="<md5>"` and `crs:Table_<md5>="…"`: a LookTable, encoded as the DNG SDK's
  `dng_big_table` (`dng_big_table.cpp`): Adobe's base-85 text (alphabet `0-9a-zA-Z.-:+=^!/*?`'|()[]{}@%$#`,
  four little-endian bytes to five characters, least significant first), whose bytes are a
  little-endian uint32 length and then zlib. Inflated, it is a `dng_look_table` stream: type 0
  (LookTable), version 1, 36 hue × 16 saturation × 16 value divisions, that many (hue shift,
  saturation scale, value scale) float triplets, value slowest and saturation fastest, then the
  encoding (0, linear).
- `crs:ToneCurvePV2012` (and per-channel curves, identity): a point curve.
- `crs:Name` "Adobe Color".

The DNG SDK parses looks but never renders one, so whether Camera Raw applies a look's LookTable in
place of the DCP's ProfileLookTable or after it is not in any source found. This engine applies it
**after** the DCP's own LookTable: looks are Camera Raw's creative-profile mechanism, whose Amount
fades a look over the unchanged base profile, which a replaced table could not do. Unverified
against Lightroom; the blob carries a list of tables, so changing it is a server-side change.

## The DNG pipeline, and what this engine takes from it

From the DNG specification (1.7.1, chapter 6) and the DNG SDK (`dng_render.cpp`,
`dng_reference.cpp`, `dng_camera_profile.cpp`; 1.6/1.7 as vendored on GitHub):

1. Camera values, white-balanced, to XYZ D50: `ForwardMatrix` (interpolated between the two by the
   white's inverse temperature, and normalised so white-balanced (1, 1, 1) is D50 white), or
   without one the inverse of the interpolated `ColorMatrix`, adapted from the white to D50.
   The white's temperature is found from the camera neutral with the profile's ColorMatrices.
2. XYZ D50 to linear ProPhoto RGB.
3. `ProfileHueSatMap`, interpolated entry by entry with the same weight: in HSV (hue 0–6), shift
   the hue, scale saturation (capped at 1) and value. Trilinear in hue (wrapping), saturation and,
   for a 3-D table, value (sRGB-encoded when the encoding tag says so).
4. Exposure: BaselineExposure (+ BaselineExposureOffset from the profile) and the user's exposure,
   as a ramp that clips at 1.
5. `ProfileLookTable`, as 3, after exposure.
6. `ProfileToneCurve`, or Camera Raw's default curve when the profile has none.

This engine applies 1, 2, 3, the profile's BaselineExposureOffset, 5 and then the look's
LookTable, and returns to linear Rec. 2020 D65 (Bradford) for the rest of the edit. It differs
from the DNG pipeline on purpose in four ways:

- **No tone curve.** The engine is scene-referred: tone is the film's, or the Film-off print's, and
  the Light panel's. A display-referred curve before the film would tone the picture twice. Adobe
  Standard DCPs mostly carry none (Camera Raw then applies its own default curve, which is not in
  the profile); Adobe Color's PV2012 point curve is not applied either. So Adobe Color differs from
  Adobe Standard here in colour, not in contrast.
- **No clipping.** Camera Raw pins ProPhoto to 0–1 before the HueSatMap and clips at 1 after the
  exposure ramp. Here values above 1 keep their range (the table is read at its top value
  division, and value scales apply as ratios), and a negative component passes through unchanged
  (the table is applied to the clipped colour and the residual added back). Inside 0–1 the result
  is the DNG's.
- **The LookTable sees the original's own exposure**, not the edit's: the profile is applied once
  to the decoded original, before the Light panel, so dragging Exposure does not reprocess it. A
  non-DNG raw also lacks Camera Raw's per-camera BaselineExposure. Both move only which value
  division of a 3-D LookTable a pixel reads.
- **Camera default stays Fotufilm's**: no profile means exactly today's decode, Fotufilm's
  `CameraProfileCorrection` included. A profile replaces that correction, as it replaces the matrix.

## Everything that keeps it from being Lightroom's

The contract lists these for the importer, which flags these profiles as approximated
(`engine/request/README.md`, "Where a profile here is not Lightroom's"):

- no tone curve, and since Adobe tuned the tables under its curves, saturation and hue differ too;
- Adobe Color's table after Adobe Standard's is an inference, unchecked against Lightroom;
- the calibrations are mixed for the as-shot white, never re-picked for the edit's white balance;
- McCamy's temperature rather than the DNG SDK's Robertson;
- a DNG's CameraCalibration is not applied for the profile;
- the LookTable reads the original's own exposure, without the edit's Exposure or Camera Raw's
  per-camera baseline;
- nothing is clipped;
- Camera Raw updates change Adobe's files: the goldens record the version and each file's hash.

## What "Camera default" is not

Phones' DCPs named "Camera Default" are Adobe's rendition of a phone maker's look, not this
engine's Camera default (the raw's own colour as Fotufilm reads it). They are not offered.
