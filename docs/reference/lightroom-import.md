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
`darkroom_import_*` keys), lists the settings it has no control for yet once per feature, and those
of the later develop controls (reason `develop`) once per control, however many moved. A value whose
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
| VSCO Tri-X, `ConvertToGrayscale="True"`, `Treatment="Black & White"`, the Adobe Monochrome look | `colour.blackAndWhite` true | approximated (`black-and-white`) | Our own conversion, with the sidecar's mix; Lightroom's own Saturation and Vibrance are then exact, as it ignores them, and its HSL values are kept but not applied (`ignored-in-black-and-white`) |
| `GrayMixer<Band>` | `colour.mix<Band>` | approximated in black and white; exact in colour (`unused-in-colour`) | Lightroom keeps the mix of a colour photo without applying it |
| `Texture`, `Clarity2012`, `Dehaze` | `light.texture`, `.clarity`, `.dehaze` | approximated when moved | The same sliders; none is Lightroom's algorithm |
| `ToneCurvePV2012`, `…Red`, `…Green`, `…Blue` | `light.curveRgb`, `.curveRed`, `.curveGreen`, `.curveBlue` | approximated when not straight; dropped (`curve-unreadable`) when it has more than 32 points or its x does not increase | The points as they are, falling curves included; exact at the points, close between them |
| `ParametricShadows`, `…Darks`, `…Lights`, `…Highlights`, and the three `Parametric…Split` | `light.curveShadows` … `.curveHighlightSplit` | approximated when moved | The same regions and splits; the curve's shape is ours. A split is exact while no region has moved |
| `HueAdjustment<Band>`, `SaturationAdjustment<Band>`, `LuminanceAdjustment<Band>` | `colour.hue<Band>`, `.saturation<Band>`, `.luminance<Band>` | approximated when moved | Lightroom's eight bands, measured our way |
| `SplitToningShadowHue`, `…ShadowSaturation`, `…HighlightHue`, `…HighlightSaturation`, `…Balance` | `colour.splitShadowHue` … `.splitBalance` | approximated when moved | A hue is exact while its saturation is 0, and the balance while both are |
| `ColorGradeMidtone*`, `ColorGradeGlobal*`, `ColorGrade*Lum`, `ColorGradeBlending` | none | dropped when it does anything | Color Grading is taken by its shadows and highlights only, which Lightroom also writes as `SplitToning*` |
| `ShadowTint`, `RedHue`, `RedSaturation`, `GreenHue`, `GreenSaturation`, `BlueHue`, `BlueSaturation` | `colour.calibration…` | approximated when moved | Applied after white balance, not to the camera profile's primaries |
| `Sharpness`, `SharpenRadius`, `SharpenDetail`, `SharpenEdgeMasking` | `detail.sharpenAmount`, `.sharpenRadius`, `.sharpenDetail`, `.sharpenMasking` | approximated when sharpening is on | Exact only at 0: Lightroom's default of 40 sharpens, so it is approximated. The other three are exact while the amount is 0 |
| `LuminanceSmoothing`, `LuminanceNoiseReductionDetail`, `…Contrast`, `ColorNoiseReduction`, `ColorNoiseReductionDetail`, `…Smoothness` | `detail.noise…` | approximated when on | Far weaker than Lightroom's. What shapes a smoothing that is 0 is exact |
| No `Sharpness`, or no `ColorNoiseReduction`, in the sidecar | `detail.sharpenAmount` 40, `detail.noiseColour` 25 on a raw; 0 otherwise | no flag (there is no setting to flag) | Lightroom's defaults for a raw, which a silent sidecar means (`LIGHTROOM_RAW_DETAIL`) |
| `PostCropVignetteAmount`, `…Midpoint`, `…Roundness`, `…Feather`, `…HighlightContrast`, `…Style` | `effects.vignetteAmount` … `.vignetteHighlights`, `.vignetteStyle` (1, 2, 3 by name) | approximated when the amount has moved | Our shape and falloff. Everything but the amount is exact while the amount is 0 |
| `ProcessVersion` | none | exact from 6.7 (Process 2012); approximated before | Only Process 2012 sliders are read |
| Process 2010 sliders (`Exposure`, `Contrast`, `FillLight`, …) | none | exact in a Process 2012 edit (unused); dropped when moved in an older one | |
| `LensProfileEnable` | `lens.enabled` | exact | The Lens panel's switch. Absent is off, as in Lightroom. Built-in correction does not follow it: `lens.builtIn` is set when the original has its own correction data (`GET /original`) |
| `LensProfileFilename`, `LensProfileDigest`, `LensProfileName` | `lens.profile*` (source `adobe`) | exact when the profiles folder has the profile, whatever lens it is for and whether it is on or off; approximated (`lens-profile-unavailable`) when it is on and the folder lacks it or the engine cannot read it | The profile is found by digest, then by file name. A missing one is replaced by the automatic choice (built-in, then a matching Adobe profile, then Lensfun) in the edit itself. While immich-render has not answered, the profile is kept as recorded and the edit cannot be saved |
| `LensProfileDistortionScale`, `LensProfileVignettingScale`, `LensProfileChromaticAberrationScale` | `lens.distortionScale`, `lens.vignettingScale`, `lens.chromaticAberrationScale` | exact with the recorded profile; approximated when the profile was replaced | Left at 100 when no profile is in use over built-in data: Lightroom scales only a profile, the engine also scales built-in correction |
| `LensManualDistortionAmount`, `VignetteAmount`, `VignetteMidpoint` | `lens.manualDistortion`, `lens.vignetteAmount`, `lens.vignetteMidpoint` | approximated when moved | The engine's own shapes. A midpoint with amount 0 is exact (unused) |
| `AutoLateralCA`, `Defringe*`, `ChromaticAberrationR`, `ChromaticAberrationB` | none | dropped when set (`lens-unsupported`) | Not in the engine request |
| Lightroom's records (`Version`, `HasSettings`, `RawFileName`, `CameraProfileDigest`, `LensProfileSetup`, curve names, …) | none | exact | Not part of the look |
| Transform and Upright (`Perspective…`, `Upright…`), spot removal | none | exact at Lightroom's default; dropped when moved | Not in the editor. Transform has no part in the edit and no stage in the engine |
| Local corrections: `MaskGroupBasedCorrections`, and Process 2012's `PaintBasedCorrections`, `GradientBasedCorrections`, `CircularGradientBasedCorrections` | `masks`: one mask per correction, with its brush, linear and radial components, their operations, Amount and local sliders (`lightroom/masks-import.ts`) | approximated | The local sliders and the fall-offs are the editor's own. Positions are the sensor's in Lightroom and are turned by the original's orientation; a turned radial gradient needs the photo's shape |
| A range component of a mask (colour, luminance, depth) | left out of its mask | dropped, one flag per mask and kind | The mask then selects more than it did |
| An AI selection (`Mask/Image`) | the mask is imported empty, with its sliders kept | dropped, one flag per mask | The selection cannot be found again here |
| A mask's local sliders with no counterpart (`LocalGrain`, a mask's curves, point colour) | none | dropped, one flag per mask | |
| A mask's Amount above 100 | `amount` 100 | approximated | The editor's Amount stops at 100 |
| A mask's `LocalMoire`, `LocalDefringe` | kept in the mask (`moire`, `defringe`) | dropped (`mask-unrendered`), one flag per mask | The engine takes them and does not render them yet |
| More masks, components, strokes or brush points than the engine takes (`MASK_LIMITS`) | kept whole in the edit | approximated (`mask-limits`), one flag | What is sent to the engine is thinned to fit (`toEngineMasks`), so the photograph still renders |
| `HasCrop="True"` with `CropLeft`, `CropTop`, `CropRight`, `CropBottom`, `CropAngle` | `crop.left`, `.top`, `.right`, `.bottom`, `.angle` | exact (`crop`); approximated when beyond the part's range (0–1, ±45°) and limited; dropped (`crop-empty`) when the corners enclose nothing, leaving the whole photograph | Both take two opposite corners of the frame and its angle (engine/request/README.md, "Version 4: geometry"), but Lightroom's corners are of the image in the sensor's orientation: each is turned by the orientation Lightroom shows (the sidecar's `tiff:Orientation`, else the camera's), and a mirror reverses the angle |
| `HasCrop="False"` and its crop settings | none | exact (`crop-off`) | Lightroom ignores them while the crop is off |
| `tiff:Orientation` beyond the camera's own (turned in Lightroom) | `crop.quarterTurns`, `.mirror` | exact | The turns Lightroom adds to the orientation the engine's decode applied (`cameraOrientation`, from immich-render or the bundle, never Immich's stored value, which a sidecar's tag overrides); read beside `crs:` by `parseCrs`, outside the digest. Crop corners and mask positions are both turned by the orientation Lightroom shows |
| `CropConstrainToWarp`, `CropConstrainToUnitSquare`, `CropUnit`, `CropWidth`, `CropHeight` | none | exact (bookkeeping) | How Lightroom's crop tool behaved, not the crop |
| Anything else | none | exact at its default; dropped when moved | Unknown to the editor |

## Adding a mapping for a new control

1. Add the control's part or field to `PART_SCHEMAS` (`edit.ts`) and its group to the engine request.
2. In `lightroom/develop-import.ts`, add a row to `DEVELOP_SLIDERS` with its control (or code like
   `pointCurves` for a setting that is not one number). A row names the field, so its range and its
   resting value come from the schema; give it `unused` when it only shapes another setting. Remove
   its pattern from `NOT_YET` in `import.ts`. Word the control in `import-flags.ts` (`DEVELOP`) and
   `i18n/en.json` (`darkroom_import_develop_*`), from the contract's "Lightroom's sliders".
3. Assert the new mapping on a fixture in `develop-import.spec.ts` (`fixtures/lightroom/`: Lightroom's
   layout, invented values).
