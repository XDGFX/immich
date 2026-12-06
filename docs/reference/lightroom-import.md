# Lightroom import

How a Lightroom edit becomes one of ours (ADR 0003). The code is
`packages/edit-model/src/lightroom/import.ts`; this page says what it does today.

## Where Lightroom edits are found

The server lists an original's Lightroom edits on every `GET /fotufilm/assets/:id/edits`
(`server/src/services/fotufilm-lightroom.ts`), never caching them:

- **Sidecars** in the original's folder whose stem is the original's, or one Lightroom copy suffix
  (`-2`, `-3`, …) away from it: `X-2.xmp` beside `X.NEF`, `X.xmp` beside `X-2.CR2`. A number that is
  part of the name is not a copy suffix, so `IMG-0013.xmp` is never offered to `IMG-0014.CR2`.
  `crs:RawFileName` must agree: when it names this original, the sidecar is its; when it names
  another file in the folder, it is that file's; when it names a file that is gone, it must have the
  original's type and a related stem, so `X.xmp` written for a deleted `X.NEF` is not offered to
  `X.JPG`.
- **XMP inside the original**, for DNG, JPEG and TIFF files only, never a PSD.
- Only `crs:` with `HasSettings="True"` is a Lightroom edit, and never one marked `AlreadyApplied`.
- Two sidecars give two Lightroom edits.

Saves go only to the stem-named sidecar (`NAME.xmp` beside a raw, `NAME.ext.xmp` beside anything
else), never into the original or another sidecar.

## When it becomes an edit

The browser imports a Lightroom edit from its `crs:` settings whenever it is shown, with the
original's as-shot white from immich-render. That answer is applied whenever it arrives; until then a
Lightroom edit whose white balance needs it cannot be saved, and the top bar says it is waiting. It becomes an `ff:Edits` entry, with its `crs:` digest
in `ff:ImportedFrom`, only when it is saved. The digest (`crsDigest`) ignores layout, Lightroom's
`crs:Version` and `crs:RawFileName`.

A Lightroom edit is marked **new** when its digest differs from the one last seen for its source,
which only the database remembers (`fotufilm_original.lightroomSeen`). Picking a Lightroom edit
records it as seen, and so does saving an import of it as it is now; saving anything else, an older
import included, leaves the mark. Without a record (a rebuilt database), the digests in the sidecar's
saved edits stand in.

## How each setting maps

The contract's table of Lightroom's sliders (engine/request/README.md, "Lightroom's sliders") says
no control renders by Adobe's own algorithm, so `EXACT_WHEN_MOVED` stays empty.

Every setting gets a flag: **exact**, **approximated** or **dropped**, with a reason code and its
values (`ImportReason`); the editor words the codes (`web/src/lib/darkroom/import-flags.ts`, the
`darkroom_import_*` keys) and lists the settings it has no control for yet once per feature. A value whose
effect engine/request/README.md defines as none (exposure 0, white balance as shot, grain 0) is
exact. A moved slider is approximated until the contract says its field renders as Lightroom's does;
then its key moves into `EXACT_WHEN_MOVED`.

| `crs:` setting | Onto | Flag | Why |
|---|---|---|---|
| `WhiteBalance="As Shot"`, its `Temperature`, `Tint` | `light.temperature` 6504, `light.tint` 0 | exact | The original keeps its own white |
| Any other white balance on a raw (Custom, Auto, a preset) | `light.temperature`, `light.tint` | approximated (`white-balance-converted`) | Converted from the as-shot white in mireds and Δuv (DNG SDK's Robertson conversion); the engine balances with per-channel gains, not with Lightroom's camera matrices |
| The same beyond the engine's reach (tint past Lightroom's ±30, or beyond 2500–12000 K relative) | cut to the nearest it can | approximated (`white-balance-limited`, with how far the tint was cut in Lightroom's steps and the temperature from and to) | The edit's tint step is Δuv 0.0001, Lightroom's 1/3000 |
| The same with no as-shot white known | left as shot | dropped | Cannot be converted |
| `IncrementalTemperature`, `IncrementalTint` (non-raw) | left as shot | dropped | Lightroom's relative offset has no conversion yet |
| `Exposure2012` | `light.exposure` | approximated when moved | Same stops; the contract does not say it rolls off highlights as Lightroom's does |
| `Contrast2012`, `Whites2012`, `Blacks2012` | `light.contrast`, `.whites`, `.blacks` | approximated when moved | Same slider; the contract does not say the response matches Lightroom's |
| `Highlights2012`, `Shadows2012` | `light.highlights`, `.shadows` | approximated when moved | Fotufilm's scene-referred shaping, not Lightroom's recovery |
| `Vibrance` | `colour.vibrance` | approximated when moved | Fotufilm's chroma change |
| `Saturation` | `colour.saturation` | exact at −100 (grey); approximated otherwise when moved | A chroma multiplier, exact only at −100 and 0 |
| `GrainAmount`, `GrainSize`, `GrainFrequency` | `grain.amount`, `.size`, `.roughness` | approximated when moved | Same sliders; the contract does not say the grain matches Lightroom's. Size and roughness are exact while the amount is 0 |
| `GrainSeed` | none | approximated with grain on, exact with it off | The engine draws its own pattern from the edit |
| `CameraProfile="Adobe Standard"` or `"Adobe Color"` | `cameraProfile.name` | approximated | Adobe's colour from its own files, close but not identical: the contract lists every difference (engine/request/README.md, "Where a profile here is not Lightroom's"), first among them no tone curve. Offered only when `immich-render` lists the profile for the original's camera, which it does only when the profile builds; otherwise the editor and Immich's files show Camera default, flagged |
| `Look` named Adobe Color | `cameraProfile.name` Adobe Color | approximated (its Amount, when not 1, is said too) | As above |
| `CameraProfile="Embedded"` | Camera default | exact | The file's own colour |
| No profile named | Camera default | approximated on a raw, exact otherwise | |
| VSCO profiles, `ACR 4.4` (any `ACR n`), camera-matching `Camera …`, "Adobe Adaptive (beta)", any other | Adobe Standard | approximated | Not available here; the sliders are kept |
| Looks Adobe Vivid, Landscape, Portrait, Neutral, Monochrome | Adobe Standard | approximated | |
| Any other `Look` (a creative profile) | none | dropped | |
| VSCO Tri-X, `ConvertToGrayscale="True"`, `Treatment="Black & White"`, the Adobe Monochrome look | `colour.saturation` −100, vibrance 0 | approximated | Lightroom's black-and-white mix is not here yet; Lightroom's own Saturation and Vibrance are then exact, as it ignores them |
| `ProcessVersion` | none | exact from 6.7 (Process 2012); approximated before | Only Process 2012 sliders are read |
| Process 2010 sliders (`Exposure`, `Contrast`, `FillLight`, …) | none | exact in a Process 2012 edit (unused); dropped when moved in an older one | |
| Lightroom's records (`Version`, `HasSettings`, `RawFileName`, `CameraProfileDigest`, curve and lens profile names, …) | none | exact | Not part of the look |
| `HasCrop="True"` with `CropLeft`, `CropTop`, `CropRight`, `CropBottom`, `CropAngle` | `crop.left`, `.top`, `.right`, `.bottom`, `.angle` | exact (`crop`); approximated when beyond the part's range (0–1, ±45°) and limited; dropped (`crop-empty`) when the corners enclose nothing, leaving the whole photograph | Both take two opposite corners of the frame and its angle (engine/request/README.md, "Version 4: geometry"), but Lightroom's corners are of the image in the sensor's orientation: each is turned by the orientation Lightroom shows (the sidecar's `tiff:Orientation`, else the camera's), and a mirror reverses the angle |
| `HasCrop="False"` and its crop settings | none | exact (`crop-off`) | Lightroom ignores them while the crop is off |
| `tiff:Orientation` beyond the camera's own (turned in Lightroom) | `crop.quarterTurns`, `.mirror` | exact | The turns Lightroom adds to the original's EXIF orientation; read beside `crs:` by `parseCrs`, outside the digest |
| `CropConstrainToWarp`, `CropConstrainToUnitSquare`, `CropUnit`, `CropWidth`, `CropHeight` | none | exact (bookkeeping) | How Lightroom's crop tool behaved, not the crop |
| Curves, HSL, black-and-white mix, colour grading, calibration, sharpening and noise reduction, texture, clarity and dehaze, lens corrections, transform and Upright (`Perspective…`, `Upright…`), post-crop vignette, masks, spot removal | none | exact at Lightroom's default; dropped when moved | Not in the editor yet; each later ticket maps its own. Transform has no part in the edit and no stage in the engine |
| Anything else | none | exact at its default; dropped when moved | Unknown to the editor |

## Adding a mapping for a new control

1. Add the control's part or field to `PART_SCHEMAS` (`edit.ts`) and its group to the engine request.
2. In `import.ts`, add a row to `SLIDERS` (or code like `whiteBalance` for a setting that needs
   converting), or its key to `EXACT_WHEN_MOVED` when the contract says it renders as Lightroom's.
   Remove its pattern from `NOT_YET`. Word it in `import-flags.ts` and `i18n/en.json`
   (`darkroom_import_slider_*`).
3. Assert the new mapping on a real, scrubbed fixture in `import.spec.ts` (`fixtures/lightroom/`).
