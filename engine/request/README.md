# Engine request and `immich-render`: the contract

What the engine takes and what `immich-render` returns. The edit model maps an edit to an engine
request; this document fixes the request and the container's API, and nothing here maps an edit.
`schema.json` is the request as JSON Schema; `examples/` holds example requests, which the unit tests check parse (`engine-request.test.mjs`).
A change to either file is made in its own commit and named in the hand-off notes.

## The engine request

One JSON object, rendered the same way by the browser engine (`render(session, image, request)`)
and by `immich-render` (`POST /render`). Every group and every field may be left out, and is then
its default; an unknown field or a value outside its range is an error, never clamped.

```json
{
  "requestVersion": 1,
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
  "seed": 0
}
```

| Field | Range | Default | Unit, meaning | Whose |
|---|---|---|---|---|
| `requestVersion` | 1 | 1 | This document's version. | ours |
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

## The browser bundle

`web/static/engine/immich-engine.js` reports `ENGINE_API_VERSION` **2**, the version that renders
the engine request:

| Export | What |
|---|---|
| `ENGINE_API_VERSION` | 2. Version 1 (#29's bundle) took Fotufilm's own edit instead. |
| `REQUEST_VERSION`, `PROCESS_VERSIONS` | 1, and the process versions this bundle renders, `[1]`. |
| `parseEngineRequest(request)` | The request with every default filled in, or throws `EngineRequestError` (its `field` names the offending field, as `light.contrast`). |
| `stocks()` | `[{ id, name }]`, the films this bundle carries. |
| `openOriginal(file, { onProgress })` | Decodes an original into scene light. |
| `asShotWhite(image)` | An opened original's as-shot white, `{ x, y }`, or `null`. |
| `createSession()` | A render session (it keeps films and buffers between renders). |
| `render(session, image, request, { maxEdge, onProgress, bitDepth })` | Develops the image with an engine request, long edge at most `maxEdge` (default 1600). Resolves `{ canvas, pixels, width, height, backend }`: RGBA8 Display P3 pixels with a one-step dither, and `backend` `webgpu`, `simd` or `reference`. With `bitDepth: 16`, RGBA16 Display P3 pixels, rounded, and `canvas` null. Rejects with `EngineRequestError` for a request that breaks the schema. |

A film's pack is fetched the first time a render uses it, not at page load.

## `immich-render`

A long-lived container (built from this repo: see `engine/render/README.md` for the build and run
commands) that renders one original at a time with the Linux engine library. It is an HTTP/1.1
server on port 3010, with no authentication: it must only be reachable on the Docker network it
shares with Immich's server.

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
| 500 | `render-failed` | The engine failed while rendering. |
| 503 | `starting` | The engine library is still loading (seconds after start). Retry later. |
| 503 | `busy` | Eight renders are already accepted: one running and seven waiting. A `Retry-After` header says when to try again. |

One render runs at a time, and holds its turn until its response has been sent or the caller has
gone, so a caller that reads slowly delays the next; a response not sent within 120 s is cut off.
A request whose caller leaves while it waits is not rendered. Requests that arrive meanwhile wait their turn
in order of arrival, seven at most, so a caller should allow for queueing in its timeout (a cold film can take 20 s to compile; a
24-megapixel raw takes seconds).

### `GET /original?path=…`

Decodes an original and reports `{ "width": …, "height": …, "asShotWhite": { "x": …, "y": … } | null }`:
its full size after orientation and default crop (the size `POST /render` returns), and its
as-shot white. `path` is as `original` above, with the same errors (403, 404, 422). It queues with
renders.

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
