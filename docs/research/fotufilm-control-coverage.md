# Fotufilm's editor controls: what the darkroom covers

Which of the controls in Fotufilm's own editor (the Mac/Flutter app) our darkroom offers, and what
the rest would take. Research only: it proposes no layout.

## Sources and terms

- **Fotufilm's editor.** Our vendored copy (`engine/fotufilm`) has no `flutter/` tree, so every
  panel listed here comes from the upstream clone (newer `main`): `flutter/lib/ui/inspector/*`
  (`panels.dart` maps each panel to its file), `flutter/lib/model/editor.dart` (`enum Panel`) and
  `flutter/lib/model/catalogue.dart` / `phone_decks.dart`, which hold the field lists. The control
  catalogue behind those panels (`tools/controls/controls.json`) is the same in both copies: same
  version and the same 121 fields. So each control below is in our engine, and only the Flutter UI
  is upstream-only.
- **Order.** Inspector tabs Film, Expose, Develop, Print (`Panel.tabs`), then the canvas tools
  (Crop, Selective, Pipeline), then the panels a scanned negative swaps in (Film → Negative, Roll).
  Sections in each tab follow the order of its `*Panel()` function.
- **Status:** **Yes** means the darkroom has a control that does the same job. **Part** means it
  has one that does part of the job, or the engine runs it but nobody can set it. **No** means it
  is missing. **n/a** marks view aids and buttons, which are not counted.
- **PB:** a Fotufilm profile setting. The engine solves the film's pack again with that setting:
  in the browser through `web/src/profile-settings.js` `profileRequestControls` (the 54 MB profile
  builder, fetched the first time it is used), and on Linux through `profileRequest.controls`. No
  Halide is needed: the engine already takes any profile field.
- **TR:** our translator, `engine/request/engine-request.mjs` `fotufilmRequest`. It starts from
  Fotufilm's `defaultEdit(stock)` and fills in only the fields it knows. Everything else renders
  at Fotufilm's default: medium `null` (the film's own), format `null` (the film's own),
  `digitalReference: "auto-levels"`, no filters, `halationModel: "legacy"`,
  `sceneLight: "unspecified"`, empty `profile` except `halation`.
- **EM:** `packages/edit-model/src/edit.ts` `PART_SCHEMAS` and `develop-fields.ts`.
- **Spec:** issue #27, "Spec: photo editing in Immich with the Fotufilm engine" (on XDGFX/immich,
  not in `docs/`). Stories 25 and 28 cut the Film panel down to the stock plus strength, grain and
  halation.

## Film tab

| Control | Status | Engine | EM / translator | Darkroom | Adding it, or why it is out |
|---|---|---|---|---|---|
| **Loaded Film:** Stock | Yes | pack per stock | `film.stock` → TR `defaultEdit(stock)` | Film panel, film browser | Spec stories 25–27 |
| **Film Format:** format (gauge) | No | `edit.format`; PB request `format` | not carried: the film's own gauge | none | Pinned on purpose. Commit 401771298 says native matched the camera sensor ("a phone's is 16 mm, three times the grain and halation"), so the browser's film-own gauge was adopted for parity. Adding it reopens that decision: M |
| Magnified Detail | n/a | — | — | — | View aid for the format tiles |
| **Film Condition:** Expired (0–20 yr) | No | PB `expired` | none | none | No record found. A film-part field passed into the PB settings, as `halation` is: S once a general path exists |
| **Halation:** Halation Model (Legacy / Layered Transport) | No | `edit.halationModel`, `render-session.js` | none, so always `legacy` | none | No record found. A top-level edit field in TR: S. The Effects halation (below) assumes the legacy model's numbers |
| Halation (stops from the film's) | Yes | PB `halation` | `film.halation` → TR `settings.halation` | Film panel | Spec story 28; README `film.halation` |
| Halation Return | Part | PB `halationReturn` | `effects.halationAmount`, "the engine's Halation Return", in our own post-film stage (Immich `Detail.h`) | Effects › Halation | Spec story 37 wanted halation that works with Film off, so it was rebuilt in our stage and turns the film's own off (`FILM_HALATION_OFF`) |
| Halo Colour | Part | PB `halationColour` | `effects.halationColour` (0–1) | Effects › Halation | As above |
| Base Thickness | Part | PB `baseThickness` | `effects.halationRadius` (µm) stands in for the spread | Effects › Halation | As above. Physical spread controls were not ported |
| Return Spectrum (curve) | No | PB `halationSpectrum` | none | none | No record found. Needs a curve editor in the UI: M |
| Base Haze | No | PB `halationHaze` | none | none | No record found. S through PB, but it conflicts with the Effects halation |
| Anti-Halation | No | PB `antiHalation` | none | none | As above |
| Pressure Plate | No | PB `pressurePlate` | none | none | As above |
| Estimated Halation Shape | No | PB `estimatedHalation` | none | none | As above |

A film with a fixed profile (`profile.settings == "fixed"`) hides every film setting in Fotufilm.
Our Film panel does not check for this.

## Expose tab

| Control | Status | Engine | EM / translator | Darkroom | Adding it, or why it is out |
|---|---|---|---|---|---|
| **Light:** Camera Preflash | No | `params.cameraPreflash`, `engine.js` | none | none | No record found. A `params` value: S |
| Exposure | Yes | `params.ev` | `light.exposure` → `ev` | Light › Tone | Spec story 29 |
| Highlights | Yes | `params.highlights` | `light.highlights` (÷100) | Light › Tone | Lightroom range (ADR 0003) |
| Shadows | Yes | `params.shadows` | `light.shadows` (÷100) | Light › Tone | As above |
| Regional (`localTone`) | Part | `edit.localTone`, `engine.js` | the request has `light.localTone` (default true) and TR sets it; EM has no field, so it is always on | none | No record found. Already in the contract, so it needs only an EM field and a switch: S |
| **Source Illuminant:** illuminant menu | No | `edit.sceneLight` → `render-session.js` `sourceIlluminant` | none (`unspecified`) | none | No record found. Interacts with our white balance, which Linux applies as RGB gains (README `light.temperature`): M |
| Source Illuminant (K), for Custom | No | `params.sceneLightKelvin` | none | none | With the above |
| **White Balance:** Temperature | Yes | `params.temperature` | `light.temperature` (2500–12000) | Light › White balance | README: applied as RGB gains on both hosts, not Fotufilm's spectral shift |
| Tint | Yes | `params.tint` | `light.tint` | Light › White balance | As above |
| (scanned negative's balance) | n/a | see "Scanned negatives" | | | |
| **Color:** Saturation | Yes | `params.saturation` | `colour.saturation` (LR −100–100 → 0–2) | Colour | ADR 0003 |
| Vibrance | Yes | `params.vibrance` | `colour.vibrance` | Colour | ADR 0003 |
| **Grade:** grade deck (3 bands × warmth, tint, level) | Yes | `params.grade<Band><Axis>` | `grade.*` | Grade (shadows, midtones, highlights) | Spec story 35 |
| Black Point (output level) | No | `params.blackPoint`, `color-controls.js` | none | none | No record found. A `params` value: S |
| White Point (output level) | No | `params.whitePoint` | none | none | As above |
| Encoded Grade (`gradeSpace`) | No | `edit.gradeSpace` | none | none | No record found. S, but it changes how the existing grade behaves, so old edits must keep the default |
| Reset Grade | n/a | — | — | panel reset | Button |
| **Long Exposure:** shutter (reciprocity) | No | PB `shutter`, for films with stated reciprocity | none | none | No record found. Could default from the EXIF exposure time: S–M |
| **Filters:** filter stack (add, replace, reorder, remove) | No | `edit.filters`, `lens-filters.js`; PB request `filters` | none (`[]`) | none | No record found. TR already passes `filters` in `profileRequest`. Needs an EM list and a picker: M |
| Filter metering | No | `edit.filterMetering` | none (`throughTheLens`) | none | With the above |
| **Lens:** RAW Corrections | Part | native decoders only | `lens.builtIn`, our own geometry stage | Lens panel | Spec story 46 (built-in correction first) |
| Lens Correction on/off | Yes | Fotufilm's lens plan | `lens.enabled` | Lens panel switch | Spec story 53 |
| Lens profile | Yes | Fotufilm catalogue and imported JSON | `lens.profileSource/Name/…`: Adobe `.lcp` or Lensfun, through our geometry stage | Lens panel (Make, Model, Profile) | Spec stories 45–52; ADR 0003 |
| Amount (one scale) | Part | `lens.amount` | replaced by three scales (`distortionScale`, `vignettingScale`, `chromaticAberrationScale`) | Lens › scales | Spec: "Lightroom's three lens scales replace Fotufilm's single amount" |
| Distortion (manual) | Yes | `lens.distortion` | `lens.manualDistortion` | Lens › manual | Spec story 54 |
| Vignetting (manual) | Yes | `lens.vignetting` | `lens.vignetteAmount`, `vignetteMidpoint` | Lens › manual | Spec story 54 |
| Red / Cyan fringe (manual) | No | `lens.redCyan` | none | none | `lightroom-import.md`: `ChromaticAberrationR/B` and `Defringe*` dropped as `lens-unsupported`. M (a Halide stage of ours) |
| Blue / Yellow fringe (manual) | No | `lens.blueYellow` | none | none | As above |
| Import Lens Profiles… | Part | Fotufilm JSON profiles | Adobe `.lcp` from the profiles folder, plus Lensfun | Lens panel menu | Spec stories 45, 52 |
| **HDR Highlights:** Range, Roll-Off | No | PB `hdrRange`, `hdrRollOff` | none | none | Out of scope on purpose. Spec: "HDR editing and Ultra HDR rendered copies" |

## Develop tab

| Control | Status | Engine | EM / translator | Darkroom | Adding it, or why it is out |
|---|---|---|---|---|---|
| **Development:** Push (−2, 0, +1, +2 stops) | No | PB `push` | none | none | No record found. S–M (first PB field after halation) |
| Bleach Bypass (Off / Half / Full) | No | PB `bleach`, colour negatives only | none | none | No record found. S |
| **Grain:** Grain (× film's) | Yes | `params.grain` | `film.grain` % → ×1 | Film panel | Spec story 28. Our Grain panel's amount, size and roughness are Lightroom's grain, an extra layer (ADR 0003) |
| Mottle | No | PB `grainMottle` | none | none | Spec story 36 asks for "the film's own grain controls when a film is set" in the Grain panel. Not built. S |
| Grain Model (Standard / Film) | No | PB `grainModel` | none | none | Story 36. S; the five below need `grainModel: film` |
| Grain Size | No | PB `filmGrainSize` | none | none | Story 36. S |
| Colour Grain | No | PB `filmColourGrain` | none | none | Story 36. S |
| Red, Green, Blue Layer (3 sliders) | No | PB `film{Red,Green,Blue}Layer` | none | none | Story 36. S |
| Scan Softness | No | PB `filmScanSoftness` | none | none | Story 36. S |
| New Grain Pattern | No | `edit.seed` | `seed` = FNV-1a of the edit id (`engine-request.ts` `grainSeed`) | none | Commit f459e3d9a: the seed comes from the edit id so the preview and server render share a pattern. A reroll needs an EM offset: S |
| **Colour Separation:** Couplers | No | PB `couplers` | none | none | No record found. S |
| Separation (coupler reach) | No | PB `couplerReach` | none | none | S |
| Edge Contrast | No | PB `couplerSelf` | none | none | S |
| Fringe Amount | No | PB `chromaticFringeAmount` | none | none | S |
| Fringe Radius | No | PB `chromaticFringeRadius` | none | none | S |

The catalogue also has `couplerRedGreen` and `couplerGreenBlue`, which the Flutter panel does not
show. They are not counted.

## Print tab

| Control | Status | Engine | EM / translator | Darkroom | Adding it, or why it is out |
|---|---|---|---|---|---|
| **Output:** Output medium, with Match Film | No | `edit.medium`, `mediumFollowsFilm`, `output-media.js`; PB request `medium` | none: the film's own default medium | none | Pinned on purpose for parity. Commit 401771298: native had used Digital Reference, the browser the film's own (`PrintPaper.default`). Also touches ahead-of-time variants (`FotufilmAotVariants.h`) and Linux compiles "the films in use" (spec story 123): M–L |
| Receiver bands (R, G, B), Saved Bands | No | PB `screen{Red,Green,Blue}Band` | none | none | No record found. M (band editor UI) |
| Screen Conversion (Reference Exposure, Graded Print, Auto Levels) | No | `edit.digitalReference` | none (`auto-levels`) | none | No record found. S |
| Auto Exposure, Pick Neutral | No | `browser-print-timing.js` | none | none | Host actions that write printer settings. M, after the medium |
| Viewing Illuminant | No | PB `printLight` | none | none | S, after the medium |
| Paper Surface (Clean / Glossy / Lustre / Matte) | No | PB `printSurface` | none | none | S, after the medium |
| Channel Contrast Match | No | PB `printCorrection` | none | none | S |
| Red, Green, Blue Light | No | PB `printer{Red,Green,Blue}` | none | none | S |
| Negative Viewing | No | PB `negativeViewing` | none | none | S |
| Paper Grade (screen) | No | PB `screenGrade` | none | none | S |
| Scan Exposure (screen) | No | PB `screenExposure` | none | none | S |
| Cyan/Red, Magenta/Green, Yellow/Blue, Reset CMY | No | PB `screen{Cyan,Magenta,Yellow}` | none | none | S. Overlaps the Grade panel |
| Scanner Look | No | PB `labScanLook` | none | none | S |
| Dodging | No | PB `labScanDodging` | none | none | S |
| Highlight Detail, Shadow Detail | No | PB `highlightDetail`, `shadowDetail` | none | none | S |
| Colour space (Display P3) | n/a | — | — | — | Info row. We also print to Display P3 |
| **Lamp:** Enlarger (Diffuser / Condenser) | No | PB `enlarger` | none | none | S, after the medium |
| Simulated Printer | No | PB `printerEnabled` | none | none | S |
| Lamp Temperature | No | PB `printerLamp` (2800–3600 K) | none | none | S |
| Paper Exposure | No | PB `printerExposure` | none | none | S |
| Magenta Filter, Yellow Filter | No | PB `printer{Magenta,Yellow}` | none | none | S |
| Printer Preflash | No | PB `printerPreflash` | none | none | S |
| **Frame:** Frame (film border, slide mount, paper border…) | No | `edit.printFrame`, `print-frame.js` | none (`none`) | none | No record found. Changes the output's size, so it touches crop, rendered copies and thumbnails: M. Commit 47cae85ab only fixed our geometry stage hiding Fotufilm's print-frame flag |
| Edge Printing | No | `printFrameEdgePrinting` | none | none | With Frame |
| Frame Number | No | `printFrameNumber` | none | none | With Frame |
| Frames | No | `printFrameCount` | none | none | With Frame |
| Camera | No | `printFrameCamera` | none | none | With Frame |
| **Export:** Export Photo… | Part | host | server rendered copies | Save | Spec stories 116, 123: rendered copies replace manual export |

The catalogue's `printFrameMargin` (Border Width) is not in the Flutter panel, so it is not counted.

## Canvas tools

| Control | Status | Engine | EM / translator | Darkroom | Adding it, or why it is out |
|---|---|---|---|---|---|
| **Crop:** Rotate Left | Yes | Fotufilm geometry | `crop.quarterTurns`, our geometry stage | Crop mode | Spec story 41 |
| Flip | Yes | as above | `crop.mirror` | Crop mode | Spec story 41 |
| Four-Corner Crop | No | Fotufilm crop shape `corners` | none (rectangle and angle) | none | No record found. M–L (keystone geometry) |
| Aspect ratio | Yes | — | crop ratios | Crop mode | Spec stories 41, 43 |
| Straighten | Yes | `straighten` | `crop.angle` | Crop mode | Spec story 41 |
| Perspective Vertical, Horizontal | No | `perspectiveVertical/Horizontal` | none | none | `lightroom-import.md`: Transform and Upright are dropped when moved. M–L (geometry stage, import) |
| **Selective:** kind (colour, light, subject), Sample | No | `edit.selective`, `selective.js` | masks are brush, linear and radial only (`masks.ts`) | Masking mode | Out of scope on purpose. Spec: AI subject selection and range components (colour, luminance) left out. L |
| Reach sliders, Show Mask, Clear | Part | as above | mask components, overlay toggle (O) | Masking mode | Different selection model, same purpose |
| Selection Light (exposure, tone, WB, colour) | Yes | per-selection `params` | each mask's local Light, Colour, Effects, Detail | Masking mode | Spec story 62 |
| Selection Regional, Match Photograph | No | `selection.localTone` | none | none | As Regional above |
| **Pipeline:** stage viewer, stage difference | No | `stage` | none | none | A diagnostic view, not an edit. No record found |

## Scanned negatives (Fotufilm swaps these panels in for a negative)

| Control | Status | Engine | EM / translator | Darkroom | Adding it, or why it is out |
|---|---|---|---|---|---|
| Negative: suggested films | No | `negative-document.js` | none | none | No record found. Cal's library is digital captures (spec, "Rough size of the library"). L for the whole set |
| Film Base: sample clear film | No | `negative-reading.js` | none | none | As above |
| Picture Area | No | as above | none | none | As above |
| Scan Setup: Scanned With, Scanned Under | No | as above | none | none | As above |
| Scan Correction: Colour Separation (crosstalk), Density Strength, Flare | No | as above | none | none | As above |
| Balance (on the frame or the roll) | No | as above | none | none | As above |
| Roll: Colour Balance across frames | No | as above | none | none | As above |

## Elsewhere in the app

| Control | Status | Engine | EM / translator | Darkroom | Adding it, or why it is out |
|---|---|---|---|---|---|
| Auto Adjust (toolbar menu) | No | `autoAdjustment` (runtime) | none | none | Spec story 83 asks for "auto" preset values, a different feature. M |
| Tone curve chart above the inspector | n/a | — | — | Light › Curve is an editable curve | Fotufilm's chart only shows the curve |

## Tally

102 controls are counted, one per table row with a status other than n/a. A row that groups
sibling sliders, such as R, G and B, counts once. **20 are covered, 9 partly covered and 73
missing.**

The missing ones fall into two kinds:

- **Fotufilm profile settings (PB)**, 42 of the 73: film condition, development, the film's
  grain, colour separation, halation physics, and the whole Print tab. The engine already renders
  every one of them, and TR already has the path: `film.halation` goes through
  `settings`, and the Linux host's `profileRequest` already carries `controls`, `format`, `medium`
  and `filters`. What each one lacks is an EM field, a request-contract field (version 6, or a
  `film.settings` map) and a UI control. Each change re-solves the pack, as halation already does,
  so dragging these sliders costs more than dragging a kernel parameter.
- **Halide or geometry work of our own:** manual chromatic aberration, perspective, four-corner
  crop, colour and subject selection, scanned negatives.

The only deliberate exclusions on record:

- format and medium, pinned for parity (commit 401771298);
- halation re-homed in Effects (spec story 37);
- HDR editing (spec, out of scope);
- subject and range selection (spec, out of scope);
- Transform/Upright and manual CA, dropped on import (`lightroom-import.md`).

The spec's Film-panel stories (25, 28) leave the remaining film controls out by omission, not by
any stated reason. Story 36 asked for the film's own grain controls, and they were never built.

## Missing film controls, ranked

By likely value to someone after a film look. Effort assumes a general PB path is built once
(M, together with the first control), after which most PB controls are S.

| # | Control(s) | Why it matters | Effort |
|---|---|---|---|
| 1 | Push / pull (Develop › Development) | The best-known film darkroom choice: contrast, grain and colour shift together | M (builds the PB path), then S |
| 2 | Output medium and Match Film, with Viewing Illuminant and Paper Surface | Negative to paper or scan is half of how a stock looks; we always print to the film's default | M–L (parity, Linux kernel variants) |
| 3 | The film's own grain: Grain Model, Mottle, Grain Size, Colour Grain, layers, Scan Softness | Spec story 36 already promised these. They grade the grain character beyond "more or less" | S |
| 4 | Bleach Bypass | A classic look, a single chip control | S |
| 5 | Expired | Cheap, popular "found film" look | S |
| 6 | Print frame and edge printing | Film borders and rebates are a strong film signifier | M |
| 7 | Colour separation (couplers, fringe) | Film's edge and colour crispness | S |
| 8 | Halation physics (model, anti-halation, base haze, pressure plate, return spectrum) | Finer halation, but it must be reconciled with the Effects halation | M |
| 9 | Lens filters and metering (81A, diffusion…) | In-camera look with the right film response | M |
| 10 | Enlarger lamp and printer lights | Darkroom-style colour timing; overlaps WB and Grade | S each, after #2 |
| 11 | Film format (gauge) | Grain and halation scale with frame size; phones would read as 16 mm | M |
| 12 | Regional switch, output levels (black and white point), New Grain Pattern, Screen Conversion | Small finishing controls; Regional is already in the contract | S |
| 13 | Long exposure, Source Illuminant, Camera Preflash | Niche; Source Illuminant interacts with our RGB-gain white balance | S–M |
