# Lensfun's lens data

Lensfun's lens database (`data/db/*.xml` in [lensfun/lensfun](https://github.com/lensfun/lensfun)),
converted to the JSON the engine reads for `lens.profile` `{ "source": "lensfun", "maker", "model" }`
(`engine/request/README.md`, "Version 4: geometry"). `engine/request/lens-lensfun.mjs` turns a
converted lens into a RadialModel (`engine/request/lens-model.mjs`) and matches lenses to a
photograph.

## Licence

The **data** is CC BY-SA 3.0, by the Lensfun contributors. We convert it and ship it with
`LENSFUN-DATA-LICENSE.txt` (the attribution, the commit, and the licence's text), which goes
everywhere the converted files go. The converted files are an adaptation and stay under CC BY-SA 3.0.

The **library** is LGPL-3.0. It is never built, linked or copied here: its sources were read to
learn the formulas and conventions below, and `lens-lensfun.mjs` is our own code from them.

## The pin

Commit `43f9e001ab66c4fcdd4f400463f13b72f94b2288` of `lensfun/lensfun`, as GitHub's tarball
`https://codeload.github.com/lensfun/lensfun/tar.gz/43f9e001ab66c4fcdd4f400463f13b72f94b2288`,
sha256 `3b99da7dd74815462f4f2cc5eb0c4756c4ecff25e6cff2bbc56f4c74f727612d`. The `lensfun` stage of
`engine/docker/Dockerfile` fetches it, checks the checksum and converts it into `/opt/lensfun`.
Nothing of Lensfun's is committed here. To move the pin, change both build arguments there.

## Running it

```sh
node engine/tools/lensfun/convert.mjs --db LENSFUN/data/db --commit SHA --out DIR \
  [--licence LENSFUN/docs/cc-by-sa-3.0.txt]
```

`DIR` must be empty or absent. The output is deterministic: files read in name order, makers and
cameras sorted, numbers as JavaScript prints them, no dates. At the pin: 1469 lenses of 77 makers
(from 1571 `<lens>` entries: 94 lenses are listed more than once, once per sensor size they were
calibrated on, and 3 have no calibration data),
1057 cameras, about 4 MB.

Tests: `node --test engine/tools/lensfun/*.test.mjs engine/request/lens-lensfun.test.mjs`. The one
that converts Lensfun's real data reads `IMMICH_LENSFUN_DB`, or LightCraft's copy in
`~/Library/Application Support/LightCraft/lensfun`, and skips when neither is there.

## Formats

`index.json`:

```json
{ "format": 1,
  "source": { "name": "Lensfun", "repository": "https://github.com/lensfun/lensfun", "commit": "43f9…", "path": "data/db" },
  "licence": { "name": "CC BY-SA 3.0", "url": "…", "attribution": "…" },
  "lenses": 1469, "cameras": 1057,
  "skipped": { "lens without calibration": 3 },
  "makers": [ { "maker": "Panasonic", "file": "lenses/panasonic.json", "lenses": 60 } ] }
```

`skipped` also counts calibration entries of models we do not implement (`"tca acm": n`); there are
none at the pin. A maker is Lensfun's untranslated `<maker>` spelling, exactly; its file name is it
in lower-case ASCII with a hyphen for anything else (`-2` on a clash: Lensfun has both
`NIKON CORPORATION` and `Nikon Corporation`).

`lenses/<maker>.json`: `{ "format": 1, "maker", "lenses": [lens…] }`, lenses by model name. A lens:

```json
{ "maker": "Panasonic", "model": "Lumix G Vario 12-60mm f/3.5-5.6 Asph. Power OIS",
  "mounts": ["Micro 4/3 System"], "cropFactor": 2, "type": "rectilinear", "focal": [12, 60],
  "localised": { "en": { "maker": "…", "model": "…" } },
  "calibrations": [ { "cropFactor": 2, "aspectRatio": 1.3333333333333333,
      "distortion": [ { "model": "ptlens", "focal": 12, "terms": [0.0287212, -0.0853854, -0.0106763] } ],
      "tca":        [ { "model": "poly3", "focal": 12, "terms": [1.0001087, 1.0003009, 0, 0, 0, 0] } ],
      "vignetting": [ { "model": "pa", "focal": 12, "aperture": 3.5, "distance": 10, "terms": [-0.3, 0.1, 0] } ] } ] }
```

- `model` (with `maker`) is the key `lens.profile` names. A lens Lensfun lists more than once (the
  same maker and model calibrated on two sensor sizes) is one lens: its mounts joined, one
  calibration set per crop factor and aspect ratio, sets by crop factor. `cropFactor` is the
  smallest set's (the largest sensor the data covers).
- `centre` only when Lensfun gives one (`<center>`: the optical axis's offset in half the shorter
  side); `localised` only when it has translations; `type` is Lensfun's projection.
- `focal` is the range Lensfun weighs vignetting calibrations across: `<focal>` if given, widened to
  every calibration's focal length.
- `aspectRatio` is the long side over the short (`4:3` becomes 1.333…; Lensfun's default 1.5).
- `terms` are in the order of `MODELS` in `convert.mjs`, absent ones filled with Lensfun's defaults:
  `poly3` [k1]; `poly5` [k1, k2]; `ptlens` [a, b, c]; TCA `linear` [kr, kb] (default 1); TCA `poly3`
  [vr, vb, cr, cb, br, bb] (v default 1, the rest 0); `pa` [k1, k2, k3]. Distortion keeps
  `realFocal` when Lensfun gives one; the polynomial models do not use it (below).
- Entries keep Lensfun's order, not sorted: Lensfun uses the first entry's model when a set mixes
  them (one lens at the pin), and the first of two entries at one focal length.

`cameras.json`: `{ "format": 1, "cameras": [{ "maker", "model", "variant"?, "mount", "cropFactor",
"localised"? }], "mounts": [{ "name", "compat": [mount…] }] }`. A camera's `maker` and `model` are
Lensfun's spellings, which follow EXIF (`Nikon Corporation`, `Nikon D3200`); `mounts` are Lensfun's
interchangeable-lens mounts with those it lists as fitting them. A mount not listed there is a
fixed-lens camera's own.

## The models, as `lens-lensfun.mjs` implements them

All three corrections are radial about the centre, `(width/2, height/2)` plus `centre` × half the
shorter side. Sources are at the pin; "header" is `include/lensfun/lensfun.h.in`.

**Units.** Distortion and TCA (`poly3`, `poly5`, `ptlens`, `linear`) use Hugin's unit: r = 1 at
half the shorter side of the **calibration's** frame (`libs/lensfun/modifier.cpp`, the note "About
coordinate systems", lines 17–58). Vignetting (`pa`) has r = 1 at that frame's corner (same note).
The calibration's frame is its crop factor and aspect ratio: half its shorter side is
`hypot(36, 24) / crop / hypot(aspect, 1) / 2` mm (`mod-coord.cpp` and `mod-subpix.cpp`,
`rescale_polynomial_coefficients`), half its diagonal `hypot(36, 24) / crop / 2` mm
(`mod-color.cpp`, same function). The photograph's millimetres per pixel are
`hypot(36, 24) / cameraCrop / hypot(width, height)` (`modifier.cpp`, `NormScale`, line 79). So in the
photograph's pixels:

- distortion and TCA unit = `cameraCrop / calibrationCrop × hypot(width, height) / (2·hypot(aspect, 1))`
- vignetting unit = `cameraCrop / calibrationCrop × hypot(width, height) / 2`

With the camera unknown, `cameraCrop` is the calibration's own. The focal length (nominal or
`real-focal`) cancels: Lensfun's internal unit is the focal length, and it scales the terms into it
and the pixels into it by the same focal length.

**Calibration set.** Per kind, the set with the largest crop factor that the camera's crop factor is
at least 0.96 of; none such, no correction of that kind (`lens.cpp`, `InterpolateDistortion`,
line 910, and its siblings).

**Distortion** (header, `lfDistortionModel`, lines 527–555), corrected radius r_u to the original's
r_d, both in the unit:

- `poly3`: r_d = r_u (1 − k1 + k1 r_u²)
- `poly5`: r_d = r_u (1 + k1 r_u² + k2 r_u⁴)
- `ptlens`: r_d = r_u (a r_u³ + b r_u² + c r_u + d), d = 1 − a − b − c

For `poly3` and `ptlens` Lensfun enlarges the corrected image by 1/d so the centre keeps its scale
(`mod-coord.cpp`, the note at the top and `rescale_polynomial_coefficients`, lines 37–71): r_u is
replaced by r/d. In pixels, with u = r / unit: `source(r) = (r/d)(a (u/d)³ + b (u/d)² + c (u/d) + d)`.
`poly5` has no d.

**TCA** (header, `lfTCAModel`, lines 644–671), on the radius distortion gave
(`mod-subpix.cpp`, `ApplySubpixelGeometryDistortion`, lines 159–197: distortion then TCA), green
unmoved:

- `linear`: r_c = k_c r_d
- `poly3`: r_c = r_d (b_c r_d² + c_c r_d + v_c), r_d in the unit (`rescale_polynomial_coefficients`
  there, lines 13–40)

**Vignetting** `pa` (header, `lfVignettingModel`, line 749): C_d = C_s / (1 + k1 r² + k2 r⁴ + k3 r⁶),
r in the original's pixels over the vignetting unit, so the attenuation is that polynomial. Lensfun
applies it to the original before the coordinate lookup (`docs/manual-main.txt`, "How it is really
done", line 807).

**Interpolation.**

- Distortion and TCA across focal length (`lens.cpp`, lines 808–1100; `auxfun.cpp`,
  `_lf_interpolate`, line 335): a calibration at exactly the focal length is used as it is; beyond
  the calibrated range, the nearest one; otherwise a cubic Hermite spline through the calibrations
  either side (t from 0 to 1 between them), with tangents half the difference of the neighbours
  each way, or the chord where there is no further neighbour. Each term is multiplied by its
  calibration's focal length before and divided by the target's after, except TCA's first two
  (kr, kb, vr, vb), which are interpolated as they are.
- Vignetting (`lens.cpp`, `__vignetting_dist` and `InterpolateVignetting`, lines 1101–1207): inverse
  distance weighting with power 3.5 over every calibration in the set, the distance in a space of
  (focal − min) / (max − min) over the lens's focal range, 4 / aperture and 0.1 / distance (m). A
  calibration within 0.0001 is used as it is; with none within 1, no vignetting correction. With no
  focus distance recorded, the set's farthest calibration distance is used (the contract's rule).

**Where we differ from Lensfun**, all small:

- The lens's focal range for vignetting is `<focal>` widened to the calibrations'; Lensfun also
  reads a range from the model name. They differ only for a lens calibrated over part of its range.
- With no aperture recorded there is no vignetting correction (Lensfun needs one).
- Lenses Lensfun lists once per sensor size are one lens with several calibration sets; two such
  entries with the same crop factor and aspect ratio would share a set.
- Centres use continuous pixel coordinates (`width/2`); Lensfun's are pixel centres, the same point.

## Matching

`matchLensfun(lenses, cameras, { cameraMake, cameraModel, lensModel })`, after Lensfun's
`lfDatabase::FindLenses` and `MatchScore` (`database.cpp`, line 1252), best first:

1. The camera is found in `cameras.json` by EXIF's make and model, equal to any of its spellings
   ignoring case and spacing.
2. With the camera found, a lens must fit its mount (10 points; 9 for a compatible mount) and have
   a calibration set whose crop factor the camera's is at least 0.96 of (Lensfun's crop score, 2 to
   10 points, best for a camera a little smaller than the calibration's frame).
3. With a lens model recorded, every word of it must be in the lens's name (or a translation),
   words split as Lensfun's `lfFuzzyStrCmp` does (`auxfun.cpp`): runs of digits (a trailing `.0`
   dropped), of punctuation, or of other characters, lower case, lone punctuation and a lone `f`
   left out. The score is 80 × 2·common / (words in both names). A focal range both names state
   ("12-60mm") must agree.
4. With no lens model, only a fixed-lens camera's own lens (its mount, not a Lensfun mount).

`lensfunMakers(index, cameras, exif)` gives the makers whose files to load: those whose name is a
word sequence in the lens's make and model or the camera's make, Lensfun's camera spellings
included ("NIKON CORPORATION" finds `Nikon`).
