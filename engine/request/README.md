# Engine request and `immich-render`: the contract

What the engine takes and what `immich-render` returns. The edit model maps an edit to an engine
request; this document fixes the request and the container's API, and nothing here maps an edit.
`schema.json` is the request as JSON Schema, with one keyword of ours, `since`, the `requestVersion` a field needs (a field newer than its request is refused). Rules that compare one field with another are not in it but in `parseEngineRequest`, each stated with its field below: a point curve's x strictly increasing, the parametric splits strictly increasing, the crop's left before right and top before bottom, and a `lens.profile`'s fields and its exclusion of `builtIn`, and the masks' brush points and strokes in all. Our second keyword is `discriminator` beside `oneOf` (a mask component's `kind` picks its shape) and `required` is honoured. `examples/` holds example requests, which the unit tests check parse (`engine-request.test.mjs`).
A change to either file is made in its own commit and named in the hand-off notes.

## The engine request

One JSON object, rendered the same way by the browser engine (`render(session, image, request)`)
and by `immich-render` (`POST /render`). Every group and every field may be left out, and is then
its default; an unknown field or a value outside its range is an error, never clamped.

```json
{
  "requestVersion": 3,
  "processVersion": 1,
  "film":   { "enabled": true, "stock": "portra400", "strength": 100, "grain": 1, "halation": 0 },
  "light":  { "enabled": true, "temperature": 6504, "tint": 0, "exposure": 0, "highlights": 0,
              "shadows": 0, "contrast": 0, "whites": 0, "blacks": 0, "localTone": true },
  "colour": { "enabled": true, "vibrance": 0, "saturation": 1 },
  "grade":  { "enabled": true,
              "shadows":    { "warmth": 0, "tint": 0, "level": 0 },
              "midtones":   { "warmth": 0, "tint": 0, "level": 0 },
              "highlights": { "warmth": 0, "tint": 0, "level": 0 } },
  "grain":  { "enabled": true, "amount": 0, "size": 25, "roughness": 50 },
  "seed": 0,
  "cameraProfile": "Adobe Color"
}
```

Version 3 adds `light.texture`, `light.clarity`, `light.dehaze` and these groups (all shown at their
defaults; "Version 3: the remaining develop controls" below has each field):

```json
{
  "curve": { "enabled": true,
             "parametric": { "shadows": 0, "darks": 0, "lights": 0, "highlights": 0,
                             "shadowSplit": 25, "midtoneSplit": 50, "highlightSplit": 75 },
             "point": { "rgb": [[0, 0], [255, 255]], "red": [[0, 0], [255, 255]],
                        "green": [[0, 0], [255, 255]], "blue": [[0, 0], [255, 255]] } },
  "hsl": { "enabled": true,
           "hue":        { "red": 0, "orange": 0, "yellow": 0, "green": 0, "aqua": 0, "blue": 0, "purple": 0, "magenta": 0 },
           "saturation": { "red": 0, …the same eight bands },
           "luminance":  { "red": 0, …the same eight bands } },
  "blackAndWhite": { "enabled": false, "red": 0, "orange": 0, "yellow": 0, "green": 0, "aqua": 0,
                     "blue": 0, "purple": 0, "magenta": 0 },
  "splitToning": { "enabled": true, "shadowHue": 0, "shadowSaturation": 0, "highlightHue": 0,
                   "highlightSaturation": 0, "balance": 0 },
  "calibration": { "enabled": true, "shadowTint": 0, "redHue": 0, "redSaturation": 0, "greenHue": 0,
                   "greenSaturation": 0, "blueHue": 0, "blueSaturation": 0 },
  "vignette": { "enabled": true, "amount": 0, "midpoint": 50, "roundness": 0, "feather": 50,
                "highlights": 0, "style": "highlight-priority" },
  "sharpening": { "enabled": true, "amount": 0, "radius": 1, "detail": 25, "masking": 0 },
  "noiseReduction": { "enabled": true, "luminance": 0, "luminanceDetail": 50, "luminanceContrast": 0,
                      "colour": 0, "colourDetail": 50, "colourSmoothness": 50 },
  "effects": { "enabled": true, "halation": { "amount": 0, "radius": 150, "colour": 0 } }
}
```

| Field | Range | Default | Unit, meaning | Whose |
|---|---|---|---|---|
| `requestVersion` | 1–5 | 5 | This document's version. Version 2 added `cameraProfile`; version 3 the remaining develop controls; version 4 `crop` and `lens`; version 5 `masks` (below). A request carrying a field newer than its version is refused, naming the field (`cameraProfile` in a version-1 request, `hsl` or `light.texture` in a version-2 one); without them it means what it always meant. A parsed request (`parseEngineRequest`) is stated in this version: every field filled in, `requestVersion` 5. | ours |
| `cameraProfile` | `"Adobe Standard"`, `"Adobe Color"`, or absent | absent | How a camera raw's colours are first read (see "The camera profile" below). Absent is Camera default: the raw's own colour as the engine read it before version 2, bit for bit. `null` is refused, as is any other name. | ours |
| `processVersion` | 1 | 1 | The process version to render with (ADR 0002). Only 1 exists. | ours |
| `film.enabled` | bool | true | The Film panel's switch. `false` is Film off: the scene is printed straight to Display P3 with no emulsion, and `stock`, `strength`, `grain` and `halation` are ignored. | ours |
| `film.stock` | a stock id, or `null` | `null` | The film. `null` is also Film off. Ids are the engine's, as `stocks()` lists them in the browser. | Fotufilm |
| `film.strength` | 0–200 | 100 | Lightroom's profile Amount, in %: 0 is the Film-off print, 100 the film, 200 the film's difference from Film off doubled. Blended in linear Display P3 after the print, before our grain and the grade; the Film-off print is the scene through the same light and colour controls at the Film-off exposure, its highlights and shadows keyed as the film's are, and Contrast, Whites and Blacks metered as Film off meters them (a colour film at 0 renders Film off exactly). A black-and-white film stays black and white at every strength, as Lightroom keeps a B&W profile's treatment at any Amount: the blend is made in colour and then, as the film's print is, averaged over R, G and B, so 0 is the Film-off print's channel mean, not the colour Film-off print. | ours |
| `film.grain` | 0–2 | 1 | The film's own grain, a multiplier on the stock's measured granularity. 0 removes it. | Fotufilm (`params.grain`) |
| `film.halation` | −6–6 | 0 | The film's halation in stops from the stock's own: 0 is the stock's look, −6 turns it off. A film setting: any value but 0 has the film's profile solved again at it, in the browser by Fotufilm's profile builder (54 MB, fetched on first use). | Fotufilm (`profile.halation`) |
| `film.push` | −2–2 | 0 | Push or pull development, stops: one of the stops the film develops at (the edit model's `STOCKS`, `pushStops`). Version 6; a film setting. A stop the film does not develop at, or a film with no development data, develops normally on both hosts. | Fotufilm (`profile.push`) |
| `film.bleach` | 0, 0.5, 1 | 0 | Bleach bypass: none, half or full. Version 6; a film setting, for a colour negative only: any other film ignores it on both hosts. | Fotufilm (`profile.bleach`) |
| `film.expired` | 0–20 | 0 | Years the film was kept past its expiry, at room temperature. Version 6; a film setting. | Fotufilm (`profile.expired`) |
| `film.grainModel` | `clump`, `film` | `clump` | How the film's grain is made: Fotufilm's standard grain, or crystals on the film. Version 6; a film setting. | Fotufilm (`profile.grainModel`) |
| `film.grainMottle` | `film`, `none`, `light`, `moderate`, `heavy`, `maximum` | `film` | Larger, softer clusters in the grain: the film's own, or an amount. Version 6; a film setting. | Fotufilm (`profile.grainMottle`) |
| `film.grainSize` | 0.5–4 | 1 | The film grain model's crystal size, a multiplier of the film's. Version 6; a film setting, read only with `grainModel` `film`. | Fotufilm (`profile.filmGrainSize`) |
| `film.colourGrain` | 0–1 | 1 | The film grain model's colour speckle: 1 is each layer's own, 0 one shared grain. Version 6; a film setting, read only with `grainModel` `film` and for a colour film. | Fotufilm (`profile.filmColourGrain`) |
| `film.medium` | a paper id, or `null` | `null` | The print paper: the output medium the film is printed, scanned or viewed on, one the film offers (the edit model's `STOCKS`, `media`). `null` is the film's own. Version 6. | Fotufilm (`edit.medium`; the Linux host's `profileRequest.medium`) |
| `light.enabled` | bool | true | The Light panel's switch. `false` renders every `light` field at its default. | ours |
| `light.temperature` | 2500–12000 | 6504 | White balance, Kelvin, relative to the scene's own light: 6504 leaves it unchanged. The light named is balanced away, as Lightroom's Temperature does: lower is cooler (4000 K gives red ×0.79, blue ×1.64), higher is warmer. Applied as RGB gains on both hosts (`whiteBalanceGains`), not as Fotufilm's native spectral shift of the scene light, which runs the other way. | Fotufilm (`params.temperature`) |
| `light.tint` | −100–100 | 0 | Green (−) to magenta (+), Δuv × 10⁴ off the Planckian locus. | Fotufilm (`params.tint`) |
| `light.exposure` | −5–5 | 0 | Stops. | Fotufilm (`params.ev`) |
| `light.highlights` | −1–1 | 0 | Scene-referred shaping above mid-grey, up to 3 stops at ±1. | Fotufilm (`params.highlights`) |
| `light.shadows` | −1–1 | 0 | The same below mid-grey. | Fotufilm (`params.shadows`) |
| `light.localTone` | bool | true | Highlights and shadows follow each region's brightness rather than each pixel's. | Fotufilm (`localTone`) |
| `light.contrast` | −100–100 | 0 | Lightroom's Contrast: slope of the tone scale about mid-grey. | ours, pre-film |
| `light.whites` | −100–100 | 0 | Lightroom's Whites: the brightest tones. | ours, pre-film |
| `light.blacks` | −100–100 | 0 | Lightroom's Blacks: the darkest tones. | ours, pre-film |
| `colour.enabled` | bool | true | The Colour panel's switch. | ours |
| `colour.vibrance` | −1–1 | 0 | Chroma change weighted toward muted colours. | Fotufilm (`params.vibrance`) |
| `colour.saturation` | 0–2 | 1 | Chroma multiplier. | Fotufilm (`params.saturation`) |
| `grade.enabled` | bool | true | The Grade panel's switch. | ours |
| `grade.{shadows,midtones,highlights}.{warmth,tint,level}` | −1–1 | 0 | Fotufilm's grade grid, applied to linear Display P3 after the print. | Fotufilm (`params.grade<Band><Axis>`) |
| `grain.enabled` | bool | true | The Grain panel's switch. | ours |
| `grain.amount` | 0–100 | 0 | Lightroom's Grain Amount. 0 adds none. Runs with or without a film, on top of the film's own grain. | ours, post-film |
| `grain.size` | 0–100 | 25 | Lightroom's Grain Size. | ours, post-film |
| `grain.roughness` | 0–100 | 50 | Lightroom's Grain Roughness. | ours, post-film |
| `seed` | integer 0–4294967295 | 0 | Picks the grain pattern (the film's and ours). The same seed and original give the same grain on both hosts, so the parity test covers grain. The edit model sets it from the edit: the 32-bit FNV-1a hash of the edit id's UTF-8 bytes, so the preview, the server's render and any re-render of one edit share a pattern, and two edits of one original differ. | Fotufilm (`seed`) |

Fotufilm's own fields keep Fotufilm's units: an imported Lightroom value is converted by the edit
model, not by the engine. The fields marked "ours" take Lightroom's parameters and ranges (ADR 0003)
and are Halide stages of ours behind the hooks (`fotufilm/Sources/FotufilmHalide/Immich/`).

A switch that is off renders its group at the defaults in the table, so a request with a group
switched off renders exactly like the same request with that group left out. Grain with Film off
is our grain alone, since the film's grain needs a film.

### The original's as-shot white

Lightroom's absolute Temperature and Tint convert to `light.temperature` and `light.tint` only
against the original's as-shot white. Both hosts report it, from the same decoder (fix 1,
`seedAsShotWhite`), as CIE 1931 chromaticity `{ "x": 0.3923, "y": 0.3881 }`, or `null` for an
original that is not a camera raw or records none: the browser as `asShotWhite(image)` on an opened
original, `immich-render` as `GET /original`. The parity test checks that the two agree. Turning xy
into Lightroom's Temperature and Tint (Adobe's DNG SDK conversion) is the edit model's.

Masks (#35) are version 5's `masks` ("Version 5: masks"); a request of an earlier version never
changes meaning.

Version 6 adds the film settings `push`, `bleach`, `expired`, `grainModel`, `grainMottle`,
`grainSize` and `colourGrain`, and the print paper `medium`. Each at its default asks for nothing,
so the stock's sealed pack renders as before. A film setting the film does not offer is left out
on both hosts: the browser's profile request leaves it out, and the Linux host's
`WebNativeEdit.document(for:)` does the same.

### Version 3: the remaining develop controls

Every field takes Lightroom's parameter, range and default (ADR 0003) except the Effects panel's
halation, which takes the engine's own. Each group has its panel switch, `enabled`, as the groups
above, except `blackAndWhite`, whose `enabled` is Lightroom's Treatment (Black & White) and is off
by default. A request with every version-3 field at its default renders bit for bit as one without
them. What a stage at its default costs: the scene pass (noise reduction, texture, clarity, dehaze,
sharpening, halation) and the geometry stage are not run at all; the per-pixel stages in Fotufilm's
kernels (curves, HSL, the mix, toning, calibration, vignette) are compiled into every kernel and,
on the CPU, still computed under their switches: measured, 30 ms per 8.4 megapixels on the Linux
host's 12 threads where a plain copy takes 2 to 3 ms, so about 90 ms on a 24-megapixel render and
more in the browser's single-threaded SIMD; on WebGPU it is a little shader arithmetic. They add
0.3% to a SIMD kernel's code (1,668,410 bytes against 1,663,622 for one develop variant), so they
are not what made the SIMD link need 10 GB.

| Field | Range | Default | Unit, meaning | Lightroom (`crs:`) |
|---|---|---|---|---|
| `light.texture` | −100–100 | 0 | Local contrast of fine detail (a band of 1.5 to 6 original pixels). | `Texture` |
| `light.clarity` | −100–100 | 0 | Local contrast of larger areas (about 0.8% of the frame's short edge). | `Clarity2012` |
| `light.dehaze` | −100–100 | 0 | Removes (+) or adds (−) the veil of haze, judged from each region's darkest channel against its brightness (about 3% of the short edge). | `Dehaze` |
| `curve.parametric.{shadows,darks,lights,highlights}` | −100–100 | 0 | Lightroom's parametric curve: each region raised (+) or lowered (−). | `ParametricShadows`, `ParametricDarks`, `ParametricLights`, `ParametricHighlights` |
| `curve.parametric.shadowSplit`, `midtoneSplit`, `highlightSplit` | 0–100, strictly increasing | 25, 50, 75 | Where the four regions meet, % of the tone scale. A split not above the one before it is refused. | `ParametricShadowSplit`, `ParametricMidtoneSplit`, `ParametricHighlightSplit` |
| `curve.point.{rgb,red,green,blue}` | 2–32 points `[x, y]`, each 0–255, x strictly increasing | `[[0, 0], [255, 255]]` | Lightroom's point curves: the composite, then each channel's, through the points; held flat left of the first point and right of the last. | `ToneCurvePV2012`, `ToneCurvePV2012Red`, `…Green`, `…Blue` (`x, y` pairs) |
| `hsl.{hue,saturation,luminance}.{red,orange,yellow,green,aqua,blue,purple,magenta}` | −100–100 | 0 | Lightroom's HSL, per band. Hue turns the band's colours by up to 30° about the neutral axis (toward the next band at +100), their luminance kept; a colour the turn would take below zero (or below its own lowest channel, where that is negative) gives up only as much chroma as keeps it there; saturation scales their chroma (−100 is grey, +100 doubles it); luminance moves their light by up to 1.5 stops, more the more saturated a colour is. Band centres (hue, degrees): red 0, orange 30, yellow 60, green 120, aqua 180, blue 240, purple 270, magenta 300. | `HueAdjustment<Band>`, `SaturationAdjustment<Band>`, `LuminanceAdjustment<Band>` |
| `blackAndWhite.enabled` | bool | false | Lightroom's Treatment: true renders black and white, and `hsl` is then not applied (Lightroom keeps HSL's values but shows the B&W Mix in their place). | `ConvertToGrayscale` |
| `blackAndWhite.{red,…,magenta}` | −100–100 | 0 | How light each band's colours render in grey, up to a stop either way for a saturated colour. All 0 is the luminance of the colour as printed. | `GrayMixerRed`, … `GrayMixerMagenta` |
| `splitToning.shadowHue`, `highlightHue` | 0–360 | 0 | Hue of the tint, degrees. | `SplitToningShadowHue`, `SplitToningHighlightHue` |
| `splitToning.shadowSaturation`, `highlightSaturation` | 0–100 | 0 | Strength of the tint; 0 is none. | `SplitToningShadowSaturation`, `SplitToningHighlightSaturation` |
| `splitToning.balance` | −100–100 | 0 | Moves the crossing point toward the highlights (−, more of the shadow tint) or the shadows (+). | `SplitToningBalance` |
| `calibration.{red,green,blue}Hue` | −100–100 | 0 | Turns that primary about the neutral axis, up to 15°: red toward green at +100, green toward blue, blue toward red (Lightroom's directions). Neutrals stay neutral. | `RedHue`, `GreenHue`, `BlueHue` |
| `calibration.{red,green,blue}Saturation` | −100–100 | 0 | Scales that primary's chroma by up to half again (+) or half (−). | `RedSaturation`, `GreenSaturation`, `BlueSaturation` |
| `calibration.shadowTint` | −100–100 | 0 | Green (−) or magenta (+) in the shadows. | `ShadowTint` |
| `vignette.amount` | −100–100 | 0 | Darkens (−) or lightens (+) toward the frame's corners. 0 is none. | `PostCropVignetteAmount` |
| `vignette.midpoint` | 0–100 | 50 | How far in the falloff starts (0: near the centre). | `PostCropVignetteMidpoint` |
| `vignette.roundness` | −100–100 | 0 | 0 follows the frame's shape as an ellipse; 100 is a circle; −100 a rectangle of the frame's shape, its corners square. | `PostCropVignetteRoundness` |
| `vignette.feather` | 0–100 | 50 | Softness of the falloff's edge. | `PostCropVignetteFeather` |
| `vignette.highlights` | 0–100 | 0 | In `highlight-priority` and `colour-priority`, how much bright areas keep their light under a darkening vignette. | `PostCropVignetteHighlightContrast` |
| `vignette.style` | `"highlight-priority"`, `"colour-priority"`, `"paint-overlay"` | `"highlight-priority"` | Lightroom's Style: 1, 2, 3. | `PostCropVignetteStyle` |
| `sharpening.amount` | 0–150 | 0 | Strength of sharpening. 0 is none (Lightroom's default for a raw is 40, for a JPEG 0: the importer writes what the sidecar or its default says). | `Sharpness` |
| `sharpening.radius` | 0.5–3 | 1 | Size of the detail sharpened, in pixels of the original. | `SharpenRadius` |
| `sharpening.detail` | 0–100 | 25 | Low values damp sharpening's halos at strong edges; high values sharpen everything alike. | `SharpenDetail` |
| `sharpening.masking` | 0–100 | 0 | 0 sharpens everywhere; higher values sharpen only edges, leaving smooth areas. | `SharpenEdgeMasking` |
| `noiseReduction.luminance` | 0–100 | 0 | Smooths luminance noise. 0 is none. | `LuminanceSmoothing` |
| `noiseReduction.luminanceDetail` | 0–100 | 50 | Higher keeps more fine detail (a smaller threshold of what counts as noise). | `LuminanceNoiseReductionDetail` |
| `noiseReduction.luminanceContrast` | 0–100 | 0 | Higher gives back some of the contrast smoothing removed. | `LuminanceNoiseReductionContrast` |
| `noiseReduction.colour` | 0–100 | 0 | Smooths colour noise. 0 is none (Lightroom's default for a raw is 25). | `ColorNoiseReduction` |
| `noiseReduction.colourDetail` | 0–100 | 50 | Higher keeps more colour at fine edges. | `ColorNoiseReductionDetail` |
| `noiseReduction.colourSmoothness` | 0–100 | 50 | Higher smooths colour over a larger area. | `ColorNoiseReductionSmoothness` |
| `effects.halation.amount` | 0–100 | 0 | The engine's Halation Return: the light a bright area returns around itself as a halo, % of its red light. 0 is none. Films measure about 3; 10–15 is the heavy glow of scanned CineStill. | none (the engine's own, `halationReturn`) |
| `effects.halation.radius` | 0–1000 | 150 | The halo's spread, a Gaussian sigma in micrometres of a 35 mm frame (24 mm on the short edge), and never less than two pixels of the render (below that a halo cannot be seen, and its grid would be the whole frame's size). | none |
| `effects.halation.colour` | 0–1 | 0 | The engine's Halo Colour: 0 is a colour film's red halo (green returned at 5% of red, blue at 1%); 1 keeps the light's own colour, as a black-and-white film's halo does. | none (the engine's own, `halationColour`) |

The Effects panel's halation is ours and works with Film off. With a film set it adds to the film's
own halation (`film.halation`), which is a film setting; `filmHalation(stockId)` in the browser
bundle gives a film's halation in these three numbers, for the panel to start from. To have ours
stand in for the film's, the app also sets `film.halation` to −6 (off).

### Version 4: geometry (crop and lens corrections)

Two groups, `crop` and `lens`. Both are the identity at their defaults, and a request without them
renders as before, pixel for pixel: no lens correction (as today) and the whole photograph.
The geometry stage (`Immich/Geometry.h`) renders them on both hosts, planned by `geometry.mjs`; the
host gives the plan the photograph's size and the original's lens data (`lens-builtin.mjs`), so a
request with a crop or lens correction needs an opened original, not just a path.

```json
{
  "crop": { "enabled": true, "quarterTurns": 0, "mirror": false, "angle": 0,
            "left": 0, "top": 0, "right": 1, "bottom": 1 },
  "lens": { "enabled": true, "builtIn": false, "profile": null,
            "distortionScale": 100, "vignettingScale": 100, "chromaticAberrationScale": 100,
            "manualDistortion": 0, "vignetteAmount": 0, "vignetteMidpoint": 50 }
}
```

| Field | Range | Default | Meaning | Lightroom (`crs:` / `tiff:`) |
|---|---|---|---|---|
| `crop.enabled` | bool | true | The crop's switch: false renders the whole photograph, unturned, unmirrored. | — |
| `crop.quarterTurns` | 0, 1, 2, 3 | 0 | Clockwise quarter turns of the photograph. | `tiff:Orientation`, the part of it the user set |
| `crop.mirror` | bool | false | Mirror left to right, after the turns. | `tiff:Orientation`'s mirrored values |
| `crop.angle` | −45–45 | 0 | Straighten, degrees: the crop rectangle's sides turned from the photograph's axes; positive turns the rectangle clockwise, so the photograph shows turned anticlockwise. | `CropAngle` |
| `crop.left`, `crop.top` | 0–1 | 0, 0 | One corner of the crop rectangle, a point of the turned photograph: fractions of its width and height. | `CropLeft`, `CropTop` |
| `crop.right`, `crop.bottom` | 0–1, not the same point as (`left`, `top`) | 1, 1 | The opposite corner, likewise. With `angle` 0 these are the rectangle's edges; with an angle they are still its two corners as points of the photograph, and its sides run along the photograph's axes turned by `angle`. | `CropRight`, `CropBottom` |
| `lens.enabled` | bool | true | Lightroom's Enable Profile Corrections: whether `profile` corrects. Built-in correction does not follow it. | `LensProfileEnable` |
| `lens.builtIn` | bool | false | Correct by the original's own data: a Panasonic RW2's tag `0x0119` (distortion, with its zoom) or a DNG's WarpRectilinear (distortion, and lateral chromatic aberration with three planes) and FixVignetteRadial. Refused (`lens-unavailable`) for an original without such data (`GET /original` says which have it). A lens profile in use replaces it: `builtIn: true` with an enabled `profile` is refused. | `LensProfileIsEmbedded`, and Lightroom's always-on built-in correction for Micro Four Thirds and DNG |
| `lens.profile` | `null`, `{ "source": "adobe", "file", "digest" }`, or `{ "source": "lensfun", "maker", "model" }` | null | The lens profile. Adobe's: the `.lcp` file's name, its MD5 (32 hex digits), or both; matched by digest first, then file name, among the profiles folder's files, whatever lens the photograph was taken with. Lensfun's: the lens's maker and model exactly as Lensfun's database spells them. A profile the host cannot find is refused (`lens-unavailable`), never replaced. | `LensProfileFilename`, `LensProfileDigest`, `LensProfileName` (Adobe only) |
| `lens.distortionScale`, `lens.vignettingScale`, `lens.chromaticAberrationScale` | 0–200 | 100 | How much of the profile's (or built-in data's) distortion, vignetting and lateral chromatic aberration correction to apply, %: 0 none, 100 the profile's, 200 twice it. | `LensProfileDistortionScale`, `LensProfileVignettingScale`, `LensProfileChromaticAberrationScale` |
| `lens.manualDistortion` | −100–100 | 0 | Manual distortion on top of the profile: + corrects barrel (pulls the middle in), − pincushion. | `LensManualDistortionAmount` |
| `lens.vignetteAmount` | −100–100 | 0 | Manual lens vignetting on top of the profile: + lightens the corners, − darkens them; about the photograph's centre, not the crop's (unlike `vignette`). | `VignetteAmount` |
| `lens.vignetteMidpoint` | 0–100 | 50 | Where its falloff starts, from the centre. | `VignetteMidpoint` |

`lens.enabled` false with a `profile` keeps the profile recorded but unused (an imported Lightroom
edit with the profile switched off); built-in correction still applies if `builtIn` is true.
Lightroom's `AutoLateralCA` and defringe are not in version 4.

**How close a GH5's built-in correction comes to Lightroom's** (checked 6 Dec 2026,
`lens-model.test.mjs`). The ticket asked for 0.02 px on a fixture. Measured against Lightroom's own
warp of that frame (the WarpRectilinear in the DNG Lightroom made from it), the tag by ExifTool's
formula lands within **0.031 px** on the green plane (0.03114), worst at a radius of 3112 px.
**Decided 6 Dec 2026: Cal accepts 0.031 px** in place of the ticket's 0.02, because half a step of
the tag's own 16-bit rounding moves the corner by up to 0.053 px. The test holds 0.0312, which is
0.031 at the figure's precision. 0.02 is not reachable in a defensible way, for three reasons:
- **The tag's own precision is coarser than 0.02.** Each coefficient is a 16-bit word over 32768.
  Half a step of rounding in any one of words 4, 5, 8 or 11 moves the corner by up to 0.053 px.
- **The radius unit is inferred**, the half-diagonal × (1 − word 2 / 32768); ExifTool's formula names
  no unit. The plain half-diagonal misses by 0.64 px.
- **Tuning that unit would only be fitting to the test.** Setting word 2 to 145.6 instead of the
  tag's 139 would bring the worst case to 0.007 px, but that tunes the unit to this one reference,
  which is itself Lightroom's fit, not a ground truth.

The remaining error is within what the tag can express. Lateral chromatic aberration (red and blue
off by 0.45 and 1.35 px) is not in the tag at all.

The focal length, aperture and focus distance a profile is interpolated at are the original's own
(EXIF), as `GET /original` reports them; with no focus distance recorded, the profile's farthest
calibration is used. A Lensfun calibration is scaled from its crop factor to the camera's, the
camera's crop factor taken from Lensfun's camera list by the original's make and model (the
calibration's own when the camera is not listed).

#### Coordinate spaces, and where geometry sits

Geometry is the first step after the decode: one resample, so the photograph is interpolated once.

1. **The original** as the camera stored it, before its EXIF orientation. Lens data is defined
   here (an `.lcp`'s and a WarpRectilinear's centres and axes, a RW2 tag's radius); the engine maps
   it through the orientation.
2. **The photograph**: the original after its EXIF orientation, lens-corrected. The same size as the
   oriented original (`GET /original`'s `width` × `height`): lens correction moves pixels within it
   and never changes its size (a RW2's own zoom included). GainMap stays in the decode (input fix 2),
   always applied, before any of this. Lens vignetting correction and the manual lens vignette act
   here, as gains about the photograph's centre.
3. **The turned photograph**: the photograph after `quarterTurns` and then `mirror`, `W × H` pixels
   (width and height swapped for an odd number of turns). `crop.left` … `crop.bottom` are fractions of
   it. **This is the space masks (#35) should use**, as Lightroom's masks do: a point `(u, v)` is
   `(u·W, v·H)` in it, and re-cropping or straightening leaves a mask on the same content.
4. **The frame**: the crop rectangle, `Wf × Hf` pixels, `Wf = round(w)` and `Hf = round(h)` (half
   rounds up) with `w`, `h` below, at the photograph's own scale (never resampled up or down at
   full size). Everything after geometry works here, in this order: the scene pass,
   Fotufilm's scene edits, our pre-film stages, the film, our post-film stages (grain, the tone curve
   … the post-crop `vignette`), the grade. "The frame" in every earlier section of this document is
   this frame; with the default crop it is the photograph.

A frame point `(s, t)` (fractions of `Wf × Hf`; a pixel's centre is `((x + 0.5)/Wf, (y + 0.5)/Hf)`)
lies at this point of the turned photograph, in pixels:

```
a  = angle in radians;  c = cos a;  n = sin a                       (y down)
cx = (left + right)/2 · W        cy = (top + bottom)/2 · H          the frame's centre
DX = (right − left) · W          DY = (bottom − top) · H            corner to corner
w  = |DX·c + DY·n|               h  = |−DX·n + DY·c|                the frame's size
dx = (s − 0.5) · w               dy = (t − 0.5) · h
X  = cx + dx·c − dy·n            Y  = cy + dx·n + dy·c
```

`request/geometry.mjs` (`cropFrame`, `frameToTurned`, `turnedToFrame`) is this formula, the one the
hosts use. A crop whose frame comes to under one pixel either way is refused (`invalid-request`,
field `crop`).

so a frame-relative point and a turned-photograph point convert both ways with that formula and its
inverse; this is how the engine will place a mask (or anything given in turned-photograph
fractions) at each frame pixel, and how an app that keeps mask positions "relative to the frame"
(sync) converts them. A frame pixel whose point falls outside the photograph (a crop past the
edge, a straighten without enough crop, the blank edge a pincushion correction leaves) takes the
nearest edge pixel of the photograph; the app keeps the crop inside with `validRegion` (below), as
Lightroom's crop is always kept inside the image. The engine does not move or shrink a crop itself.

**Lightroom's crop.** `CropLeft`, `CropTop`, `CropRight`, `CropBottom` are two opposite corners of
the crop box as points of the image in the **sensor's** orientation (before EXIF orientation),
normalised by its width and height, and `CropAngle` turns the box as `angle` does here (a positive
value turns the image anticlockwise on screen). The importer's one conversion: turn each corner into
the turned photograph (the camera's orientation and the user's turns from Lightroom's
`tiff:Orientation`, which go to `quarterTurns` and `mirror`), and copy `CropAngle` unchanged. Checked
(6 Dec 2026) against immich-raw's Lightroom crop importer (LorinMuehlebach/immich-raw `425cee43`,
`packages/xmp/src/crop.ts`, which follows darktable's): for three Lightroom crops (no turn, angle 10;
a portrait camera turn, angle −3.56; a half turn, angle 25), `geometry.mjs` gives its centres and box
sizes to 1e-6 px (`geometry.test.mjs`). Not yet checked against a render by Lightroom itself: that
stays on Cal's list.

#### What the hosts report and serve for geometry

- **`POST /render`** returns the frame: `Wf × Hf`, the cropped edit at full resolution, never
  upscaled. `X-Immich-Render-Width` / `-Height` give it. `maxEdge` (the browser's) scales the frame.
- **`GET /original`** adds `lens`:

  ```json
  { "lens": { "make": "Panasonic", "model": "LUMIX G VARIO 12-60/F3.5-5.6", "focalLength": 25,
              "aperture": 5.6, "distance": null,
              "builtIn": { "kind": "rw2-distortion" | "dng-warp" | null, "chromaticAberration": false, "vignetting": false },
              "adobe": [ { "name": "Adobe (…)", "file": "….lcp", "digest": "32 hex", "maker": "Nikon", "model": "…", "matches": true } ],
              "lensfun": [ { "maker": "Panasonic", "model": "Lumix G Vario 12-60mm f/3.5-5.6 Asph. Power OIS", "matches": true } ] } }
  ```

  `make`/`model` the lens as the original records it (`null` when it records none: the detected
  lens for the Model menu); `builtIn.kind` whether the original carries built-in correction data
  and which; `adobe` every lens profile in the profiles folder (`[]` with no folder), `matches` true
  for those whose lens and camera fit this original, matching ones first; `lensfun` the lenses
  Lensfun's data matches for this camera and lens (the whole catalogue is the bundle's, below).
- **`GET /lens-profile?path=…&file=…&digest=…`** (either or both): the Adobe lens profile's
  numbers as our own blob (never the `.lcp`), `Cache-Control: no-store`, like `GET /profile`.
  `404 lens-unavailable` when the folder has no such profile.
- **`POST /render`** errors add `422 lens-unavailable` (not retryable): a `lens.profile` the
  container cannot find, or `builtIn` for an original without built-in data. Never rendered without
  it instead.

The browser bundle's exports for geometry (`setLensProfile`, `lensfunMakers`, `lensfunLenses`,
`builtInLens`, `frameSize(image, request)`, `validRegion`, `LensError`) are in its one table, "The
browser bundle" below.

`render` with a `region` of a cropped frame develops only that region: the geometry stage makes the
frame's region and a margin of 512 frame pixels around it (what the film's tiles and the scene pass
read beyond the region), from only the part of the photograph that needs. A film whose apron and a
scene pass whose reach together pass 512 pixels make such a render fail (`not run over this part of
the frame`) rather than render wrongly.

**Lensfun's matching** (`lens-lensfun.mjs matchLensfun`, after Lensfun's own `FindLenses`): the
camera by EXIF make and model; a lens must fit its mount and have a calibration usable on its crop
factor; every word of the EXIF lens model must appear in the Lensfun name, scored by the share they
have in common; a focal range named in both must agree. With no aperture recorded, Lensfun gives no
vignetting correction; a zoom with no focal length recorded gives no model (lens-unavailable).

**The engine never falls back.** Every substitution (a missing Adobe profile replaced by the
automatic choice, built-in replaced by a profile, a Lensfun lens for a missing Adobe one) is the
app's, made before it sends the request, and always flagged.

### The pipeline's order

Where every control acts, in order. "Scene" is scene-linear Rec. 2020; "print" is linear Display P3.

1. **Decode** (both hosts' native codecs), with the camera profile (`cameraProfile`).
2. **Geometry** (version 4): lens correction, the turns and mirror, straighten and crop, in one
   resample ("Version 4: geometry" has the spaces). Everything below works in the frame it gives.
3. **The scene pass** (ours, `Immich/Detail.h`), on the scene before any other edit, reading
   neighbouring pixels: noise reduction, then dehaze, clarity, texture and sharpening on the noise
   reduced scene, then the Effects panel's halation, then the masks' local light and colour. Skipped
   when every one is at its default and there is no mask.
4. **Fotufilm's scene edits**: white balance, highlights and shadows, saturation and vibrance.
5. **Our pre-film stages** (the `pre_film` hook): calibration, then contrast, whites and blacks.
6. **The film** (or Film off's plain print) and its strength.
7. **Our post-film stages** (the `post_film` hook): our grain; then (after a black-and-white film's
   channels are averaged) the tone curve (parametric, composite points, channel points), HSL, the
   black-and-white mix, split toning and the vignette.
8. **Fotufilm's grade**, then the output encode.

Masks (version 5) act in step 3: the scene pass's own stages take their amounts per pixel, and a
local stage at its end applies a mask's light and colour ("Version 5: masks").

### Version 5: masks

Added 6 Dec 2026 for #35. `masks` is a list of local adjustments, each a stack of components
selecting where it applies. The definition of what a mask selects is the edit model's
(`packages/edit-model/src/masks.ts`, `maskWeight`; its hand-off note, section 1): the engine renders
that function, and its tests take their numbers from it (`engine/test/masks/`). Absent, or `[]`, is
no mask and costs nothing; a request of an earlier version carrying `masks` is refused.

```json
"masks": [
  { "adjustments": { "exposure": 0.6, "clarity": 25 },
    "comps": [
      { "kind": "brush", "op": "add", "invert": false,
        "strokes": [ { "size": 12, "feather": 60, "flow": 80, "density": 100, "erase": false,
                       "pts": [ { "x": 0.2, "y": 0.3 }, { "x": 0.35, "y": 0.32 } ] } ] },
      { "kind": "linear", "op": "intersect", "invert": false, "a": { "x": 0.5, "y": 0 }, "b": { "x": 0.5, "y": 0.8 } },
      { "kind": "radial", "op": "subtract", "invert": true, "c": { "x": 0.6, "y": 0.5 },
        "rx": 0.3, "ry": 0.25, "angle": 20, "feather": 70 } ] } ]
```

This is the edit model's `toEngineMasks` output as it stands: a mask's `adjustments` already carry
its Amount (`effectiveAdjustments`), and the app leaves out hidden masks, masks with no component
and masks with no adjustment. The engine does not need them left out; it just renders them as
nothing.

**Fields and bounds** (each refused past its bound, naming the field):

| Field | Range | Default |
|---|---|---|
| `masks` | 0–32 masks | `[]` |
| `masks.N.comps` | 0–32 components, in order | `[]` |
| a component's `kind` | `brush`, `linear`, `radial` (required; a `kind` of another component's fields is refused) | — |
| `op` | `add`, `subtract`, `intersect`. The first component always adds, whatever it says. | `add` |
| `invert` | boolean | false |
| brush `strokes` | 0–1000 (required) | — |
| a stroke's `size` | 0–400 (the UI's 0.1–100; an import may pass 100) | 20 |
| `feather`, `flow`, `density` | 0–100 | 60, 100, 100 |
| `erase` | boolean | false |
| `pts` | 0–10000 points (required) | — |
| a point's `x`, `y` | −10–11, turned-photograph fractions (required) | — |
| linear `a`, `b` | points (required) | — |
| radial `c`; `rx`, `ry` | a point; 0–10, fractions of the turned photograph's width and height (required) | — |
| radial `angle`, `feather` | −360–360 degrees clockwise; 0–100 | 0, 50 |
| `adjustments` | the 19 keys below, each in the edit model's range; others refused | each 0 |

Across the whole request at most 200,000 brush points and 5000 strokes (`MASK_LIMITS`, refused at
`masks`).

**Where a mask is evaluated.** Masks are in turned-photograph fractions ("Version 4", space 3). The
engine takes each frame pixel's centre to the turned photograph by `geometry.mjs` (`cropFrame`,
`frameToTurned`: the crop's corners, angle and centre), or with `crop.enabled` false by the turns
and the mirror alone (one clockwise turn takes frame fractions `(s, t)` to `(1 − t, s)`, then the
mirror takes `x` to `1 − x`), and evaluates `maskWeight` there in pixels of the turned photograph at
the render's scale: `(x·W·k, y·H·k)` with size `W·k × H·k`, `W × H` the turned photograph and `k`
the render's pixels per photograph pixel. A brush's path is flattened as `strokePath` flattens it,
into pieces of at most 2 pixels at that scale, so a preview and a full-size render select the same
place. Each pixel is evaluated alone, so a mask is the same whole, in tiles and in a region.

**Composition**: `maskWeight` exactly: a component's own weight (`shapeWeight`: the linear and
radial smoothsteps, a brush's strokes in order with flow building towards density and the eraser
towards `1 − density`), inverted if it says so, then `add`, `subtract` or `intersect` against what
the components before it select. A mask with no component selects nothing.

**Local adjustments.** At a pixel, every key's local amount is `Σ weight × value` over the masks.
All of them act in the scene pass (step 3 of the pipeline's order), so the develop kernels are
unchanged: the scene pass's own stages read their amount per pixel, and a local stage at the pass's
end applies light and colour in scene light, before Fotufilm's scene edits, by the same formulas as
the global controls of the same name. Where a global control is a separate stage after it, the two
compose rather than add exactly; the importer flags every imported mask approximated in any case.

| Key | What it renders |
|---|---|
| `exposure` | A gain of 2^(stops) on the scene light: adds to `light.exposure` exactly. |
| `contrast`, `whites`, `blacks` | `light_tone`'s formula (`Immich/Stages.h`) at the local amount ÷ 100, keyed by the pixel's light as exposed (the global exposure and the local exposure's gains), before the global stage. |
| `highlights`, `shadows` | Fotufilm's formula (up to 3 stops at ±100, by a smoothstep over the 6 stops either side of mid-grey as exposed), keyed by the pixel's own light, not `localTone`'s grid. |
| `temp`, `tint` | A relative white balance: `whiteBalanceGains` for a declared white of `1/(1/6504 K − temp × 0.6 mired)` and our tint at `tint` (±100 is Lightroom's global ±30), as gains. Masks combine by their gains' logarithms. |
| `saturation` | Chroma about Rec. 2020 luminance × (1 + amount ÷ 100), held at 0 or above. |
| `hue` | The colour turned about the neutral axis by the amount in degrees, luminance kept, chroma given up rather than going below zero (HSL's hue turn). |
| `colourHue`, `colourSat` | Lightroom's colour swatch: each channel × (1 + (T − 1) × `colourSat` ÷ 200), `T` the hue's full colour at luminance 1; held at 0 or above. |
| `texture`, `clarity`, `dehaze` | Added (÷ 100) to the global amount at that pixel, then the scene pass's own stage: texture and clarity held to ±2, dehaze to ±1. |
| `sharpness` | Added (÷ 100) to `sharpening.amount` ÷ 100, held to −1–2.5, with the global radius, detail and masking. Below zero it takes the high-pass away: a local softening. |
| `noise` | Added (÷ 100) to `noiseReduction.luminance` ÷ 100, held to 0–1, with the global detail and contrast. |
| `moire`, `defringe` | Accepted and ignored: no stage exists. The app flags them **dropped**. |

Order in the local stage: white balance, exposure, highlights and shadows, contrast, whites and
blacks, saturation, hue, the colour swatch. A mask's effects and detail act where the scene pass's
stages are; halation (step 3's last) reads the scene before the local stage.

**Cost** (Linux, 12 threads):
- A gradient mask adds a few milliseconds to a 1600-pixel preview.
- A brush costs by its strokes × the area each covers. One stroke of 500 points adds about 25 ms to
  a preview; 50 strokes add about 400 ms (8.7 s on 24 MP).
- The browser rasterises on one thread.
- A mask's weights are rasterised again whenever the pass runs, a slider of the mask included.

### Lightroom's sliders

How each control relates to the Lightroom (Process Version 2012) slider of the same name, for the
importer to flag a setting exact or approximated. "Value" is how Lightroom's number becomes the
request's; "Rendering" is whether the engine draws it as Lightroom does. No control is rendered by
Adobe's own algorithm, so an imported setting at anything but its default renders approximately
even when its value carries over unchanged.

| Field | Lightroom (`crs:`) | Value | Rendering |
|---|---|---|---|
| `light.temperature`, `light.tint` | `Temperature` (2000–50000 K), `Tint` (−150–150) | Converted. Lightroom's pair names the light's absolute white; the engine's is relative, after the decode has balanced the original at its as-shot white (`asShotWhite`), so the edit model converts Lightroom's white against it (DNG SDK `dng_temperature`). Units differ: one step of our tint is Δuv 0.0001 along Fotufilm's illuminant locus (CIE 1960 uv); one of Lightroom's is Δuv 1/3000 (`kTintScale`), same sign (positive names a greener light and so turns the picture magenta). Our ±100 is Lightroom's ±30; beyond that the value cannot be represented. Temperature 2500–12000 K covers less than Lightroom's range too. | Approximate: per-channel gains in linear Rec. 2020 (`whiteBalanceGains`), not Lightroom's white balance in camera space through the profile's matrices. |
| `light.exposure` | `Exposure2012` (−5–5 stops) | Same number. | Approximate: a linear gain of the scene light before the film, so nothing rolls off; Lightroom compresses highlights as it brightens. |
| `light.highlights` | `Highlights2012` (−100–100) | Lightroom's ÷ 100. | Approximate, and not Lightroom's algorithm: Fotufilm's, in scene light before the film. A tone's light moves by up to 3 stops, weighted by a smoothstep of how far above mid-grey it sits as exposed: none at mid-grey, about a quarter of a stop at one stop over, 1.5 stops at three over, all 3 at six over. With `localTone` (the default) a pixel is keyed by its region's brightness (a coarse grid metered from the frame), otherwise by its own. Unlike Lightroom's: it reads scene light in stops from mid-grey, so how much of a photograph it moves follows the exposure rather than the photograph's own range; it keeps going past what the display shows (Lightroom's works within the rendered tones and recovers clipped highlights from the raw's headroom); its local keying is a smooth grid, not Lightroom's edge-aware adaptation, so a bright edge next to shade can shift a little; and a film's own response shapes what it leaves. Same direction as Lightroom. |
| `light.shadows` | `Shadows2012` (−100–100) | Lightroom's ÷ 100. | Approximate, as Highlights, below mid-grey: a quarter of a stop at one stop under, all 3 at six under. |
| `light.contrast` | `Contrast2012` (−100–100) | Same number. | Approximate: our stage scales the tone scale about mid-grey by up to half again at ±100, easing off 4 stops either side (`Immich/Stages.h light_tone`). |
| `light.whites` | `Whites2012` (−100–100) | Same number. | Approximate: tones 1–4 stops above mid-grey moved by up to 1.5 stops. |
| `light.blacks` | `Blacks2012` (−100–100) | Same number. | Approximate: tones 2–6 stops below mid-grey moved by up to 1.5 stops. |
| `colour.vibrance` | `Vibrance` (−100–100) | Lightroom's ÷ 100. | Approximate: chroma × (1 + vibrance × (1 − colourfulness)) about Rec. 2020 luminance; Lightroom also protects skin tones, which this does not. |
| `colour.saturation` | `Saturation` (−100–100) | 1 + Lightroom's ÷ 100 (−100 is 0, grey, as in Lightroom). | Approximate: a chroma multiplier about Rec. 2020 luminance; exact only at −100 (grey) and 0. |
| `grain.amount`, `grain.size`, `grain.roughness` | `GrainAmount`, `GrainSize`, `GrainFrequency` (each 0–100; size 25 and roughness 50 by default, as here) | Same numbers. | Approximate: our value noise (`Immich/Stages.h grain`), not Adobe's grain. Ours comes straight after the film, before the tone curve, HSL, the black-and-white mix, split toning and the vignette; Lightroom's grain is the last step, so here a curve or vignette also changes the grain's strength. |
| `film.strength` | a profile's Amount (0–200) | Same number, for a film. | Approximate: a blend with the Film-off print. |
| `cameraProfile` | `CameraProfile` "Adobe Standard", "Adobe Color" | Same name. | Adobe's own files, with the differences "The camera profile" lists: no profile tone curve, Adobe Color's look table after Adobe Standard's. Close, not identical. |
| `light.texture` | `Texture` (−100–100) | Same number. | Approximate: the scene pass adds (or takes away) the band between Gaussians of 1.5 and 6 original pixels of log2 luminance, soft-limited at half a stop, as a gain on the pixel's light. Lightroom's frequency split and its protection of skin and smooth areas are not reproduced. |
| `light.clarity` | `Clarity2012` (−100–100) | Same number. | Approximate: 0.7 × the pixel's log2 luminance less its surroundings' (a Gaussian of 0.8% of the short edge), soft-limited at a stop. Lightroom's clarity is edge-aware and weighted toward the midtones; ours is neither, so strong values halo at large edges more. |
| `light.dehaze` | `Dehaze` (−100–100) | Same number. | Approximate, a different model: haze is judged from the darkest channel's local average against the local luminance (3% of the short edge), in scene light before the film; removing it subtracts that floor and stretches the rest, adding it mixes toward the local average. Lightroom estimates a global airlight and a transmission map, and its result differs in contrast and colour, most at strong values. |
| `curve.parametric.*` | `Parametric*` | Same numbers. | Approximate: our own shape (each region a smooth bump reaching to the splits either side, the curve then held monotone); Adobe's is unpublished. The four regions and three splits mean what Lightroom's mean. |
| `curve.point.*` | `ToneCurvePV2012`, `…Red`, `…Green`, `…Blue` | The points as they are. | Close: a natural cubic spline through the points (Lightroom's spline differs a little between widely spaced points), read through a table of 257 samples; applied to the print's sRGB-encoded values, which is close to but not Lightroom's working space; the composite curve on each channel then the channel's own, as Lightroom does. Through the points to within a tenth of an 8-bit level, falling curves included (an inversion is `[[0, 255], [255, 0]]`); only the parametric curve is held monotone. |
| `hsl.*` | `HueAdjustment*`, `SaturationAdjustment*`, `LuminanceAdjustment*` | Same numbers. | Approximate: the bands are HSV hue on the print (Lightroom's bands are its own hue measure), each weighted by a smoothstep between neighbouring centres; hue turns by up to 30° at constant luminance, giving up chroma rather than going below zero, saturation scales chroma, luminance moves light by up to 1.5 stops in proportion to saturation. |
| `blackAndWhite.*` | `ConvertToGrayscale`, `GrayMixer*` | Same numbers. | Approximate: the print's luminance moved by up to a stop by the colour's bands, in proportion to saturation. Lightroom sets an automatic mix when converting; an import carries the sidecar's numbers. With a black-and-white film the print is already grey, so the mix changes nothing (Fotufilm's own colour filters do that job before the film). |
| `splitToning.*` | `SplitToning*` | Same numbers. | Approximate: each channel multiplied toward the tint colour (HSV hue, luminance kept) by a smoothstep crossing of the encoded tone, the balance moving the crossing. Lightroom 10's Color Grading (midtones, blending) is not covered: an import with Color Grading beyond split toning is approximated by its shadows and highlights only. |
| `calibration.*` | `ShadowTint`, `RedHue` … `BlueSaturation` | Same numbers. | Approximate: a 3 × 3 matrix on the scene after white balance (Lightroom changes the camera profile's primaries before it); hue up to 15°, saturation up to ±50%, white kept; shadow tint up to about 20% on green, in the tones two to five stops below mid-grey. |
| `vignette.*` | `PostCropVignette*` | Same numbers; style 1, 2, 3 by name. | Approximate: shape and falloff are ours (an ellipse of the frame's shape blended toward a circle or a rectangle), on the print; at roundness −100 ours is a rectangle with square corners, Lightroom's a rounded one. Lightroom's Highlights (`PostCropVignetteHighlightContrast`) is our sparing of bright areas. Post-crop: the frame is the crop once #36 adds crops. |
| `sharpening.*` | `Sharpness`, `SharpenRadius`, `SharpenDetail`, `SharpenEdgeMasking` | Same numbers. | Approximate: an unsharp mask on log2 luminance in the scene pass, before the film; detail mixes the high-pass soft-limited at a stop with one soft-limited at 0.15 stops, so a pixel's light moves by at most amount × a stop (×2.8 at 150), even beside clipped black; masking keeps it to where the blurred luminance's slope passes a threshold. Lightroom's deconvolution at high detail is not reproduced. With a film set, the film's own MTF softens what sharpening adds, as an enlarger would. |
| `noiseReduction.*` | `LuminanceSmoothing`, `LuminanceNoiseReductionDetail`, `…Contrast`, `ColorNoiseReduction`, `ColorNoiseReductionDetail`, `ColorNoiseReductionSmoothness` | Same numbers. | Approximate: luminance by a guided filter on log2 luminance (1.5 original pixels), colour by averaging each channel's ratio to luminance (a Gaussian of 1 to 7 original pixels), luminance kept. Lightroom's (and its AI Denoise) are far stronger on a noisy raw. |
| `effects.halation` | none | — | The engine's own effect: no Lightroom counterpart. |

### The camera profile

A camera profile replaces how a camera raw's colour is first read, before every other control: the
DNG specification's camera-to-XYZ step (ForwardMatrix, or ColorMatrix), the profile's HueSatMap,
its BaselineExposureOffset and its LookTable, in linear ProPhoto RGB, then back to linear Rec. 2020
for the rest of the edit (`fotufilm/Sources/CFotufilmCodecs/ImmichCameraProfile.cpp`, one source
for both hosts). "Adobe Standard" is the camera's DCP of that name; "Adobe Color" is Camera Raw's
look of that name (a LookTable) drawn after Adobe Standard. What the engine leaves out, on purpose,
and why: no tone curve (the profile's, or Adobe Color's point curve), no clipping (values above
1 and below 0 keep their range), and the LookTable sees the original at its own exposure, not the
edit's. `docs/research/camera-profiles.md` has the reasoning and what Adobe's files hold.

#### Where a profile here is not Lightroom's

Close, not identical. An imported Lightroom edit that names Adobe Standard or Adobe Color renders
with Adobe's own files, but differs from Lightroom in these ways, every one of them known:

1. **No tone curve.** Neither the DCP's ProfileToneCurve (56 of Adobe's 1,306 Adobe Standard files
   have one) nor, when a profile has none, Camera Raw's default curve, nor Adobe Color's PV2012
   point curve is applied. Adobe tuned the profiles' HueSatMaps and LookTables to be seen through
   those curves, so saturation and hue differ too, not only contrast: Adobe Color differs from
   Adobe Standard here by its table alone.
2. **Adobe Color's table after Adobe Standard's** is an inference (the DNG SDK parses looks but
   never renders them). If Camera Raw replaces the DCP's LookTable instead, Adobe Color here is off
   by Adobe Standard's LookTable. Not checked against Lightroom.
3. **The calibration weight is fixed by the as-shot white.** The two ColorMatrices, ForwardMatrices
   and HueSatMaps are mixed for the original's own white; the edit's Temperature and Tint
   (`light`) are applied later, as RGB gains, so a white balance far from the as-shot one never
   picks the matrices again as Camera Raw's does.
4. **The white's temperature by McCamy's formula**, as the decode's own does; the DNG SDK uses
   Robertson's. A slightly different mixing weight.
5. **A DNG's CameraCalibration is ignored** for the profile: the neutral it reads has only
   AnalogBalance divided out (`RawDecode.cpp`, `camera_neutral`). Camera Raw applies a DNG's
   CameraCalibration when its signature matches the profile's. Adobe has no profile for the
   library's DNG cameras today (Pixel 10, DJI MC211), so it does not arise yet.
6. **The LookTable sees the original at its own exposure.** Lightroom's sees the edit's Exposure
   and, for a raw that is not a DNG, Camera Raw's per-camera baseline exposure; here neither. Only
   which value division of a 3-D table a pixel reads moves.
7. **No clipping.** Camera Raw clips to 0–1 before the HueSatMap and after the exposure ramp; here
   values outside keep their range (inside 0–1 the result is the DNG's).
8. **Adobe's files change.** Camera Raw updates can change a camera's profile; the goldens record
   Camera Raw's version and the hash of each file they were made from (`goldens/pv1.json`), and
   fail, naming them, when this Mac's differ.

#### Which cameras have profiles

`immich-render` matches a profile to an original exactly, by name: the DCP's UniqueCameraModel
against the original's camera as LibRaw reads it (a DNG's UniqueCameraModel, otherwise LibRaw's
normalised make and model, which follow Adobe's DNG Converter). A camera whose DCP spells the
model otherwise is offered no profile (`cameraProfiles` `[]`), never another camera's. Checked on
Cal's library (Immich's EXIF table on the trial server, December 2026; one raw of each camera
probed with LibRaw): every raw camera that has an Adobe Standard DCP is named by LibRaw exactly as
its DCP names it, so all are offered profiles: Nikon D3200 and D40, Panasonic DC-GH5, Canon EOS
1100D and EOS 5D Mark III, and the 2016 Pixel's DNGs (`Pixel-Google-google`, Adobe's own name for
them). The DJI MC211 and Pixel 10 have no Adobe profile; the other cameras in the library (iPhone
5s, Nexus 5, LG-D855, GoPro HERO) left only JPEGs, which take none.

- Only a colour camera raw takes a camera profile. Camera default (no `cameraProfile`) is unchanged.
- **The engine never falls back.** A request naming a profile the host cannot render is refused
  (`profile-unavailable`); what to show instead is the app's choice.
- `immich-render` alone reads Adobe's files, from its profiles folder, and hands the browser the
  blob below (`GET /profile`). Adobe's files are never in the repo, an image or the bundle.

#### The camera profile blob

What `GET /profile` serves and the browser engine reads (`setCameraProfile`): opaque to the app.
Little-endian, version 1, built by `engine/render/camera-profiles.mjs profileBlob`:

| Bytes | What |
|---|---|
| 4 | `IMCP` |
| u32 | version, 1 (a reader refuses any other) |
| u32 | flags, 0 |
| 2 × f64 | the two calibration illuminants' temperatures, K (equal for one) |
| 4 × 9 × f64 | ColorMatrix1, ColorMatrix2 (XYZ to camera), ForwardMatrix1, ForwardMatrix2 (all zero for none), by rows |
| u32 | the number of steps, at most 8, then each step: |
| | u32 kind: 0 a HueSatMap pair, 1 a LookTable, 2 an exposure |
| | kind 0 and 1: u32 hue, saturation, value divisions; u32 value encoding (0 linear, 1 sRGB); then hue × saturation × value × (hue shift °, saturation scale, value scale) as f32, value slowest and saturation fastest; kind 0 has a second such set for the second illuminant |
| | kind 2: f32 a linear gain |
| u32 | sRGB encoding samples N (0 when no table is sRGB-encoded), then N f32 encode and N f32 decode samples over 0–1 |

Nothing may follow. The reader checks every count and value before use (divisions at most 360,
256 and 256 and a million entries a table, hue shifts within ±360°, scales 0–64) and refuses a
blob that is cut short, too long or out of range, untouched.

## The browser bundle

`web/static/engine/immich-engine.js` reports `ENGINE_API_VERSION` **10**, the version that renders
request version 6 (film settings and the print paper) and sends a presented frame's scope sample after
the frame; version 9 added `disposeSession`, version 8 request version 6, version 7 added regions at a `scale` and the `wholeFrame` refusal, version 6
`orientation`, version 5 the lens and frame exports below:

| Export | What |
|---|---|
| `ENGINE_API_VERSION` | 10. Version 9 added `disposeSession`; 8 added request version 6; 7 added regions at a `scale`; 6 added `orientation`; 5 rendered request version 4 (crop and lens); 4 request version 3 and full-size regions; 3 request version 2 (camera profiles), 2 the engine request without them; 1 (#29's bundle) took Fotufilm's own edit. |
| `REQUEST_VERSION`, `PROCESS_VERSIONS` | 6 (requests of versions 1 to 5 are still rendered), and the process versions this bundle renders, `[1]`. |
| `CAMERA_PROFILES` | `['Adobe Standard', 'Adobe Color']`, the names a request may give. |
| `setCameraProfile(image, name, blob)` | Gives an opened original the blob `GET /profile` served for it and `name` (an `ArrayBuffer` or typed array; copied). Throws `CameraProfileError` `profile-unavailable` for an unknown name or an original that is not a colour camera raw. Setting it again replaces it. The blob is read at the first render that names the profile. |
| `CameraProfileError` | An Error with `code` and `profile`: `profile-unavailable` (no blob set for that profile on this original, or not a camera raw) or `profile-invalid` (the blob was refused; `message` says why). |
| `parseEngineRequest(request)` | The request with every default filled in, or throws `EngineRequestError` (its `field` names the offending field, as `light.contrast`). |
| `stocks()` | `[{ id, name }]`, the films this bundle carries. |
| `openOriginal(file, { onProgress })` | Decodes an original into scene light. |
| `asShotWhite(image)` | An opened original's as-shot white, `{ x, y }`, or `null`. |
| `orientation(image)` | The EXIF orientation, 1 to 8, the decode applied to make an opened original's photograph: `GET /original`'s `orientation`, from the bundle's own decoders. |
| `createSession({ onGpuReady, onGpuProgress, onSample })` | A render session (it keeps films and buffers between renders). `onGpuReady(available)` is called once its GPU warm-up has ended: true when the GPU took over, false when frames stay on the CPU. `onGpuProgress({ completed, total, label })` follows the warm-up as it compiles. `onSample({ tag, pixels, width, height })` receives a presented frame's scope sample once it is read back, after the frame (the render with that `sampleTag`): a late one may follow a newer frame's, so a caller keeps only the newest. |
| `disposeSession(session)` | Ends a session the caller is done with: its developer and worker stop, and what it holds of the originals it rendered is let go. A session is never freed otherwise, as its developer's worker keeps it reachable, so each photo's sessions must be ended (the darkroom ends them when it leaves the photo): without, a filmstrip of camera raws grew by about 2 GB a photo. Resolves once it has stopped; the session is not to be rendered with again. |
| `render(session, image, request, { maxEdge, onProgress, bitDepth, region, scale })` | Develops the image with an engine request, long edge at most `maxEdge` (default 1600). Resolves `{ canvas, pixels, width, height, backend }`: RGBA8 Display P3 pixels with a one-step dither, and `backend` `webgpu`, `simd` or `reference`. With `bitDepth: 16`, RGBA16 Display P3 pixels, rounded, and `canvas` null. With `region` (`{ x, y, width, height }`, whole pixels inside `frameSize(image, request)`), only that part of the full-size render, at full size, `maxEdge` unread: the 1:1 view for sharpening, noise reduction and grain. With `scale` (more than 0, at most 1; default 1) the region is of the frame at that scale, as a zoomed preview draws it. It is exactly that part of the whole frame's render (the parity test compares it with immich-render's), but costs only what the region and the stages' reach around it cost, except that clarity, dehaze and the Effects panel's halation read every row of the frame once for their grids, which are then kept for the next region of the same frame and values. Where the request also has geometry (a crop, a turn, straightening or a lens correction), only the region's part of the frame is made, so such a region rejects with an Error whose `wholeFrame` is true. A region outside the frame throws a `RangeError`. Rejects with `EngineRequestError` for a request that breaks the schema, and with `CameraProfileError` for a `cameraProfile` this original has no usable blob for (never Camera default instead). |
| `frameSize(image, request)` | `{ width, height }` of the full-size frame: the cropped, turned size the request's `crop` gives; without `request`, the photograph after its orientation (the size `GET /original` reports). A `region` is given in this frame. Immediate: lens correction never changes the frame's size. |
| `validRegion(image, request)` | Resolves (it may load a Lensfun maker's file) to the part of the turned photograph that has pixels after lens correction, as a polygon of turned-photograph fractions, for "Keep photo in frame" and keeping a crop inside. With no lens correction it is the whole rectangle. |
| `setLensProfile(image, profile, blob)` | Gives an opened original the blob `GET /lens-profile` served, for `profile` (`{ source: 'adobe', file, digest }`). |
| `lensfunMakers()`, `lensfunLenses(maker)` | Lensfun's catalogue, from the bundle's own converted data (loaded per maker on first use): `lensfunMakers()` resolves to `[{ maker, lenses }]`, `lensfunLenses(maker)` to `[{ maker, model, mounts, cropFactor }]` (a lens fits several mounts). |
| `builtInLens(image)` | What `GET /original`'s `lens` says of the original itself (its lens fields and `builtIn`), read from the opened original's file. |
| `LensError` | `code` `lens-unavailable` (no blob set, unknown Lensfun lens, no built-in data) or `lens-invalid` (a blob refused). `render` and `validRegion` reject with it; the engine never renders without the correction. |
| `filmHalation(stockId)` | Resolves to a film's own halation in the Effects panel's numbers, `{ amount, radius, colour }` (`effects.halation`), read from its pack: what the panel starts from when a film is set. Rejects for a film the bundle does not carry. |

The scene pass (noise reduction, texture, clarity, dehaze, sharpening, the Effects panel's halation,
and the masks) runs in a worker of its own on the CPU (wasm SIMD) before each render that asks for it, whichever
developer then runs; its result is kept per prepared frame while its values stay the same, so
moving any other control does not run it again. A newer render's pass of the same frame stops an
older one still waiting or running (that render rejects with an Error whose `superseded` is true,
for the app to drop quietly), so dragging a slider
runs the pass for the latest value, not for every value on the way. Its cost grows with the
frame: a 1600-pixel preview is quick, a full-size whole frame is not, which is what `region` is for. Its module
(`immich/detail.wasm`, under a megabyte) is fetched with the first render that asks for it.

A film's pack is fetched the first time a render uses it, not at page load. A camera profile is
applied once to the opened original's samples, in a worker, the first time a render names it (a
second or two for a 24-megapixel raw), and kept for the renders after; one profiled copy is kept
per original, so switching profiles applies it again.

## `immich-render`

A long-lived container (built from this repo: see `engine/render/README.md` for the build and run
commands) that renders one original at a time with the Linux engine library. It is an HTTP/1.1
server on port 3010, with no authentication: it must only be reachable on the Docker network it
shares with Immich's server. `GET /profile` serves data derived from Adobe's camera profiles, which
may not be redistributed: the port must never be published, and the browser reaches it only
through Immich's authenticated proxy.

### `POST /render`

Request body, `Content-Type: application/json`:

```json
{ "original": "/photos/2024/05/11/P1566019.RW2", "request": { …engine request… } }
```

`original` is an absolute path inside the container, under one of the originals roots
(`IMMICH_RENDER_ORIGINALS`, `/photos` by default). The container knows only its own mounts: where
Immich's server mounts the photos elsewhere, the server maps its path to the container's, with
`IMMICH_RENDER_ORIGINALS_MAP=serverPrefix=renderPrefix` (the server's setting, as #31's server half
has it). A symlink that leads outside the roots is refused like a path outside them. The process
version is the request's `processVersion`.

Success: `200`, `Content-Type: image/png`, the body a **16-bit RGB PNG (no alpha), lossless**, at
the original's full size after its orientation and its default crop. Colour is **Display P3**:
P3 primaries, D65 white, the sRGB transfer curve, with the Display P3 ICC profile in an `iCCP`
chunk. Headers:

| Header | Value |
|---|---|
| `X-Immich-Render-Width`, `X-Immich-Render-Height` | Pixel size of the image. |
| `X-Immich-Render-Process-Version` | The process version it rendered with. |
| `X-Immich-Render-Milliseconds` | Time spent rendering, queueing excluded. |

Errors: a JSON body `{ "error": CODE, "message": TEXT }`.

| Status | `error` | When |
|---|---|---|
| 400 | `invalid-body` | The body is not JSON, or lacks `original` or `request`. |
| 400 | `invalid-request` | The request breaks `schema.json` (unknown field, value out of range, unknown stock). |
| 400 | `unsupported-process-version` | The container does not render that process version. |
| 403 | `outside-originals` | `original` is not under an originals root. |
| 404 | `original-not-found` | No readable file at `original`. |
| 413 | `body-too-large` | The body is over 16 MiB (raised from 64 KiB on 6 Dec 2026 for version 5: the largest request the masks' limits allow, every point at full precision, is under it). |
| 422 | `original-too-large` | The original is over 30 megapixels (`IMMICH_RENDER_MAX_MEGAPIXELS`): more than the container's 2 GB holds while rendering, with up to five films compiled (`engine/render/README.md` has the measurement). Checked from the file's header before decoding: a raw's by LibRaw, a JPEG's, PNG's, TIFF's, HEIF's or AVIF's, or OpenEXR's by the server. |
| 422 | `undecodable-original` | The engine cannot decode the file, or the server cannot read its size from its header (so cannot check it against the limit). |
| 422 | `profile-unavailable` | The request names a `cameraProfile` the container cannot render for this original: no profiles folder, no profile of that name for its camera, not a camera raw, or a profile file it cannot read. Not retryable; never rendered as Camera default. |
| 500 | `render-failed` | The engine failed while rendering. |
| 503 | `starting` | The engine library is still loading (seconds after start). Retry later. |
| 503 | `busy` | Eight renders are already accepted: one running and seven waiting. A `Retry-After` header says when to try again. |

One render runs at a time, and holds its turn until its response has been sent or the caller has
gone, so a caller that reads slowly delays the next; a response not sent within 120 s is cut off.
A request whose caller leaves while it waits is not rendered. Requests that arrive meanwhile wait their turn
in order of arrival, seven at most, so a caller should allow for queueing in its timeout (a cold film can take 20 s to compile; a
24-megapixel raw takes seconds).

### `GET /original?path=…`

Decodes an original and reports

```json
{ "width": 6034, "height": 4012, "asShotWhite": { "x": 0.3456, "y": 0.3591 } | null,
  "orientation": 6,
  "cameraModel": "Nikon D3200" | null, "cameraProfiles": ["Adobe Standard", "Adobe Color"] }
```

its full size after orientation and default crop (the size `POST /render` returns), its as-shot
white, `orientation` (below), its camera as a camera profile names it (a DNG's UniqueCameraModel, otherwise LibRaw's
normalised make and model; `null` for anything but a camera raw), and the camera profiles the
container can render for it: a subset of `["Adobe Standard", "Adobe Color"]` in that order, `[]`
with no profiles folder or none for that camera. `path` is as `original` above, with the same
errors (403, 404, 422). It queues with renders.

**`orientation`** (added 6 Dec 2026): the EXIF orientation value, 1 to 8, that the engine's own
decode applied to the decoded pixels to make the photograph whose `width` and `height` it reports.
A camera raw (DNG included): LibRaw's flip, which is the file's orientation as LibRaw reads it,
given as the EXIF value that makes the same turn. A JPEG, PNG or TIFF: its own orientation tag.
HEIF and AVIF turn by their own rotation and mirror boxes; the value is then what the decoder
reports, normally 1. 1 when the decode turned nothing, including an original whose pixels are
stored upright or that records no orientation. The photograph is the decoded pixels turned by it
(`geometry.mjs orientedPoint` maps a decoded point into it), so a Lightroom importer turns a
sensor-orientation crop or mask point by this value, never by a database's or a sidecar's
`tiff:Orientation`. The browser bundle's `orientation(image)` gives the same value for an opened
original.

### `GET /profile?path=…&name=…`

The camera profile blob for an original (`path`, as `original` above) and a profile `name`
(`Adobe Standard` or `Adobe Color`, URL-encoded): `200`, `Content-Type: application/octet-stream`,
`Cache-Control: no-store`, the blob ("The camera profile blob"), for the browser engine's `setCameraProfile`. The name is only
compared with the two known names, never used to find a file; profiles are matched to the
original's camera by what the profile files say (the DCP's UniqueCameraModel and ProfileName, the
look's name and base profile), not by file names. Errors:

| Status | `error` | When |
|---|---|---|
| 400 | `invalid-body` | No `name`. |
| 403 | `outside-originals` | `path` is not under an originals root, by `..` or a symlink. |
| 404 | `original-not-found` | No readable file at `path`. |
| 404 | `profile-unavailable` | No such profile for this original: an unknown name, no profiles folder, none for its camera, not a camera raw, or a profile file it cannot read. |
| 422 | `original-too-large`, `undecodable-original` | As for `POST /render` (the original is sized first). |
| 503 | `starting` | The engine library is still loading. |

It does not queue with renders. The container's profiles folder (`IMMICH_RENDER_PROFILES`,
`/profiles`) is Camera Raw's own folder or one `engine/scripts/select-profiles.mjs` filled from
it; with neither, everything works and no profile is offered.

### `GET /health`

`200` once the films in use are compiled, `503` while they compile; the body either way:

```json
{ "status": "ready" | "warming" | "starting", "processVersions": [1],
  "films": { "compiled": ["portra400"], "pending": ["trix400"], "failed": [] } }
```

A film whose compile failed is listed under `failed`, not `compiled`; its renders fail with
`render-failed`. Requests are served while films compile (they queue behind the compile), so `503` from `/health`
means slow, not refused. Use it as the container's health check.

### Films in use

At start-up the container compiles the films it has rendered before (remembered in its state
directory, `IMMICH_RENDER_STATE`) and any listed in `IMMICH_RENDER_FILMS`, plus Film off. A film
first used after start-up is compiled on its first render and remembered for the next start.
