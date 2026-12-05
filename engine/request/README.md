# Engine request and `immich-render`: the contract

What the engine takes and what `immich-render` returns. The edit model maps an edit to an engine
request; this document fixes the request and the container's API, and nothing here maps an edit.
`schema.json` is the request as JSON Schema (all but one rule: JSON Schema as `engine-request.mjs` reads it cannot say that `cameraProfile` needs `requestVersion` 2, so that rule is in `parseEngineRequest` and stated below); `examples/` holds example requests, which the unit tests check parse (`engine-request.test.mjs`).
A change to either file is made in its own commit and named in the hand-off notes.

## The engine request

One JSON object, rendered the same way by the browser engine (`render(session, image, request)`)
and by `immich-render` (`POST /render`). Every group and every field may be left out, and is then
its default; an unknown field or a value outside its range is an error, never clamped.

```json
{
  "requestVersion": 2,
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

| Field | Range | Default | Unit, meaning | Whose |
|---|---|---|---|---|
| `requestVersion` | 1 or 2 | 2 | This document's version. Version 2 added `cameraProfile`; a version-1 request carrying it is refused (field `cameraProfile`), and without it means what it always meant. | ours |
| `cameraProfile` | `"Adobe Standard"`, `"Adobe Color"`, or absent | absent | How a camera raw's colours are first read (see "The camera profile" below). Absent is Camera default: the raw's own colour as the engine read it before version 2, bit for bit. `null` is refused, as is any other name. | ours |
| `processVersion` | 1 | 1 | The process version to render with (ADR 0002). Only 1 exists. | ours |
| `film.enabled` | bool | true | The Film panel's switch. `false` is Film off: the scene is printed straight to Display P3 with no emulsion, and `stock`, `strength`, `grain` and `halation` are ignored. | ours |
| `film.stock` | a stock id, or `null` | `null` | The film. `null` is also Film off. Ids are the engine's, as `stocks()` lists them in the browser. | Fotufilm |
| `film.strength` | 0–200 | 100 | Lightroom's profile Amount, in %: 0 is the Film-off print, 100 the film, 200 the film's difference from Film off doubled. Blended in linear Display P3 after the print, before our grain and the grade; the Film-off print is the scene through the same light and colour controls at the Film-off exposure, its highlights and shadows keyed as the film's are, and Contrast, Whites and Blacks metered as Film off meters them (a colour film at 0 renders Film off exactly). A black-and-white film stays black and white at every strength, as Lightroom keeps a B&W profile's treatment at any Amount: the blend is made in colour and then, as the film's print is, averaged over R, G and B, so 0 is the Film-off print's channel mean, not the colour Film-off print. | ours |
| `film.grain` | 0–2 | 1 | The film's own grain, a multiplier on the stock's measured granularity. 0 removes it. | Fotufilm (`params.grain`) |
| `film.halation` | −6–6 | 0 | The film's halation in stops from the stock's own: 0 is the stock's look, −6 turns it off. A film setting: any value but 0 has the film's profile solved again at it, in the browser by Fotufilm's profile builder (54 MB, fetched on first use). | Fotufilm (`profile.halation`) |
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

Panels that later tickets add (curves, HSL, calibration, detail, lens, crop, masks, effects)
arrive as new groups in a later `requestVersion`; a version-1 request never changes meaning.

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
| `light.highlights` | `Highlights2012` (−100–100) | Lightroom's ÷ 100. | Approximate: Fotufilm's shaping, up to 3 stops at ±1 above mid-grey, keyed to each region's brightness (`localTone`); same direction as Lightroom. |
| `light.shadows` | `Shadows2012` (−100–100) | Lightroom's ÷ 100. | Approximate, as Highlights, below mid-grey. |
| `light.contrast` | `Contrast2012` (−100–100) | Same number. | Approximate: our stage scales the tone scale about mid-grey by up to half again at ±100, easing off 4 stops either side (`Immich/Stages.h light_tone`). |
| `light.whites` | `Whites2012` (−100–100) | Same number. | Approximate: tones 1–4 stops above mid-grey moved by up to 1.5 stops. |
| `light.blacks` | `Blacks2012` (−100–100) | Same number. | Approximate: tones 2–6 stops below mid-grey moved by up to 1.5 stops. |
| `colour.vibrance` | `Vibrance` (−100–100) | Lightroom's ÷ 100. | Approximate: chroma × (1 + vibrance × (1 − colourfulness)) about Rec. 2020 luminance; Lightroom also protects skin tones, which this does not. |
| `colour.saturation` | `Saturation` (−100–100) | 1 + Lightroom's ÷ 100 (−100 is 0, grey, as in Lightroom). | Approximate: a chroma multiplier about Rec. 2020 luminance; exact only at −100 (grey) and 0. |
| `grain.amount`, `grain.size`, `grain.roughness` | `GrainAmount`, `GrainSize`, `GrainFrequency` (each 0–100; size 25 and roughness 50 by default, as here) | Same numbers. | Approximate: our value noise (`Immich/Stages.h grain`), not Adobe's grain. |
| `film.strength` | a profile's Amount (0–200) | Same number, for a film. | Approximate: a blend with the Film-off print. |
| `cameraProfile` | `CameraProfile` "Adobe Standard", "Adobe Color" | Same name. | Adobe's own files, with the differences "The camera profile" lists: no profile tone curve, Adobe Color's look table after Adobe Standard's. Close, not identical. |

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

`web/static/engine/immich-engine.js` reports `ENGINE_API_VERSION` **3**, the version that renders
camera profiles:

| Export | What |
|---|---|
| `ENGINE_API_VERSION` | 3. Version 2 rendered the engine request without camera profiles; version 1 (#29's bundle) took Fotufilm's own edit. |
| `REQUEST_VERSION`, `PROCESS_VERSIONS` | 2, and the process versions this bundle renders, `[1]`. |
| `CAMERA_PROFILES` | `['Adobe Standard', 'Adobe Color']`, the names a request may give. |
| `setCameraProfile(image, name, blob)` | Gives an opened original the blob `GET /profile` served for it and `name` (an `ArrayBuffer` or typed array; copied). Throws `CameraProfileError` `profile-unavailable` for an unknown name or an original that is not a colour camera raw. Setting it again replaces it. The blob is read at the first render that names the profile. |
| `CameraProfileError` | An Error with `code` and `profile`: `profile-unavailable` (no blob set for that profile on this original, or not a camera raw) or `profile-invalid` (the blob was refused; `message` says why). |
| `parseEngineRequest(request)` | The request with every default filled in, or throws `EngineRequestError` (its `field` names the offending field, as `light.contrast`). |
| `stocks()` | `[{ id, name }]`, the films this bundle carries. |
| `openOriginal(file, { onProgress })` | Decodes an original into scene light. |
| `asShotWhite(image)` | An opened original's as-shot white, `{ x, y }`, or `null`. |
| `createSession()` | A render session (it keeps films and buffers between renders). |
| `render(session, image, request, { maxEdge, onProgress, bitDepth })` | Develops the image with an engine request, long edge at most `maxEdge` (default 1600). Resolves `{ canvas, pixels, width, height, backend }`: RGBA8 Display P3 pixels with a one-step dither, and `backend` `webgpu`, `simd` or `reference`. With `bitDepth: 16`, RGBA16 Display P3 pixels, rounded, and `canvas` null. Rejects with `EngineRequestError` for a request that breaks the schema, and with `CameraProfileError` for a `cameraProfile` this original has no usable blob for (never Camera default instead). |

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
| 413 | `body-too-large` | The body is over 64 KiB. |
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
  "cameraModel": "Nikon D3200" | null, "cameraProfiles": ["Adobe Standard", "Adobe Color"] }
```

its full size after orientation and default crop (the size `POST /render` returns), its as-shot
white, its camera as a camera profile names it (a DNG's UniqueCameraModel, otherwise LibRaw's
normalised make and model; `null` for anything but a camera raw), and the camera profiles the
container can render for it: a subset of `["Adobe Standard", "Adobe Color"]` in that order, `[]`
with no profiles folder or none for that camera. `path` is as `original` above, with the same
errors (403, 404, 422). It queues with renders.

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
