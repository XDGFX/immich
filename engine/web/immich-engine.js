// Immich fork: the browser engine's entry for the web app. engine/scripts/bundle-web.sh bundles
// it with Fotufilm's browser engine (engine/fotufilm/web) into web/static/engine, which the web
// app loads at runtime (web/src/lib/engine/engine.ts). Developing runs in workers; the path it took
// (WebGPU or the CPU's wasm SIMD) is logged to the console and returned with each render.
import { assetUrl, decodeRGBA, loadPack } from '../fotufilm/web/src/engine.js'
import { pageCanvasColorSpace } from '../fotufilm/web/src/canvas-color.js'
import { CONFIG } from '../fotufilm/web/src/engine-constants.js'
import { isRawFile } from '../fotufilm/web/src/media-types.js'
import { importPhoto } from '../fotufilm/web/src/photo-import.js'
import { importRaw, withCameraProfile } from '../fotufilm/web/src/raw-import.js'
import { CameraProfileError, createCameraProfiles } from './camera-profiles.js'
import { filmHalation as halationOf } from './film-halation.js'
import { createScenePass } from './scene-pass.js'
import { createGeometryPass } from './geometry-pass.js'
import { cropFrame, geometryPlan, validRegion as regionWithPixels } from '../request/geometry.mjs'
import { readLensData } from '../request/lens-builtin.mjs'
import { LensProfileError, readLensProfileBlob } from '../request/lens-adobe.mjs'
import { findLensfunCamera, lensfunModel } from '../request/lens-lensfun.mjs'
import { RenderSession } from '../fotufilm/web/src/render-session.js'
import { loadStockIndex } from '../fotufilm/web/src/stock-index.js'
import {
  CAMERA_PROFILES,
  EngineRequestError,
  PROCESS_VERSIONS,
  LensUnavailableError,
  REQUEST_VERSION,
  fotufilmRequest,
  geometryInputs,
  parseEngineRequest,
} from '../request/engine-request.mjs'

/// 11: `presentTo(session)` without a canvas: a presented frame comes back as an ImageBitmap to show
/// whole (`bitmap`). 10: a presented frame is done once drawn; its scope sample comes after it, to `createSession`'s
/// `onSample`, tagged by `render`'s `sampleTag`, and `render`'s `sample: false` asks for none. 9:
/// `disposeSession(session)`. 8: request version 6 (film settings and the print paper). 7: regions at a `scale`, and a region
/// refused for its grid stages (`wholeFrame`). 6 added request
/// version 5 (masks), and `orientation(image)`. 5 added request version 4 (crop and lens
/// corrections): `frameSize(image, request)`, `validRegion`, `setLensProfile`, `lensfunMakers`,
/// `lensfunLenses`, `builtInLens`, `LensError`. 4 added request version 3 and full-size regions; 3
/// camera profiles; 2 rendered the engine request without them; 1 took Fotufilm's own edit.
export const ENGINE_API_VERSION = 11

export { CAMERA_PROFILES, CameraProfileError, EngineRequestError, PROCESS_VERSIONS, REQUEST_VERSION, parseEngineRequest }

/// The films this build carries: [{ id, name }].
export async function stocks() {
  return (await loadStockIndex()).map(({ id, name }) => ({ id, name }))
}

/// Decodes an original (camera raw, JPEG, PNG, TIFF, HEIF) into scene light. Its lens data (EXIF,
/// built-in correction) is read from the file's bytes as immich-render reads it.
export async function openOriginal(file, { onProgress } = {}) {
  const [{ image }, bytes] = await Promise.all([
    (isRawFile(file) ? importRaw : importPhoto)(file, { onProgress }),
    file.arrayBuffer(),
  ])
  lenses.set(image, { data: readLensData(new Uint8Array(bytes)), adobe: new Map() })
  return image
}

/// A lens correction the engine cannot render as asked: `code` 'lens-unavailable' (no blob set for
/// that Adobe profile, an unknown Lensfun lens, no built-in data) or 'lens-invalid' (a blob refused).
export class LensError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'LensError'
    this.code = code
  }
}

// Per opened original: its lens data and the Adobe lens profiles' numbers it was given.
const lenses = new WeakMap()
const lensKey = (profile) => (profile.digest ? `digest:${profile.digest.toUpperCase()}` : `file:${profile.file}`)

/// Gives an opened original the blob `GET /lens-profile` served for an Adobe `profile`
/// ({ source: 'adobe', file, digest }). Throws a LensError 'lens-invalid' for a blob it refuses.
export function setLensProfile(image, profile, blob) {
  let numbers
  try {
    numbers = readLensProfileBlob(blob instanceof ArrayBuffer ? new Uint8Array(blob) : blob)
  } catch (error) {
    if (error instanceof LensProfileError) throw new LensError('lens-invalid', error.message)
    throw error
  }
  const held = lenses.get(image)
  if (!held) throw new LensError('lens-unavailable', 'Open the original with openOriginal first.')
  for (const key of [profile.digest && lensKey({ digest: profile.digest }), profile.file && lensKey({ file: profile.file })])
    if (key) held.adobe.set(key, numbers)
}

/// What the original's own file carries for its lens: { make, model, focalLength, aperture,
/// distance, builtIn: { kind, chromaticAberration, vignetting } }, as GET /original's `lens`.
export function builtInLens(image) {
  const data = lenses.get(image)?.data ?? readLensData(new Uint8Array(0))
  const builtIn = data.builtIn
  return {
    make: data.lensMake, model: data.lensModel, focalLength: data.focalLength, aperture: data.aperture,
    distance: Number.isFinite(data.distance) ? data.distance : null,
    builtIn: {
      kind: builtIn?.kind ?? null,
      chromaticAberration: builtIn?.kind === 'dng-warp' && (builtIn.warp?.planes.length ?? 0) > 1,
      vignetting: builtIn?.kind === 'dng-warp' && !!builtIn.vignette,
    },
  }
}

// Lensfun's converted data (engine/tools/lensfun), shipped in the bundle and loaded per maker.
let lensfunData = null
const lensfunFiles = new Map()
const lensfunJSON = async (path) => {
  const response = await fetch(assetUrl(`lensfun/${path}`))
  if (!response.ok) throw new Error(`No Lensfun data at ${path} (${response.status}).`)
  return response.json()
}
const lensfunBase = () => (lensfunData ??= Promise.all([lensfunJSON('index.json'), lensfunJSON('cameras.json')]).then(([index, cameras]) => ({ index, cameras })))
async function lensfunMaker(maker) {
  const { index } = await lensfunBase()
  const entry = index.makers.find((m) => m.maker === maker)
  if (!entry) return []
  if (!lensfunFiles.has(maker)) lensfunFiles.set(maker, lensfunJSON(entry.file).then((f) => f.lenses ?? f))
  return lensfunFiles.get(maker)
}

/// Lensfun's makers: [{ maker, lenses }], for the Make menu.
export async function lensfunMakers() {
  return (await lensfunBase()).index.makers.map(({ maker, lenses }) => ({ maker, lenses }))
}

/// A Lensfun maker's lenses: [{ maker, model, mounts, cropFactor }], for the Model menu.
export async function lensfunLenses(maker) {
  return (await lensfunMaker(maker)).map(({ maker, model, mounts, cropFactor }) => ({ maker, model, mounts, cropFactor }))
}

/// What fotufilmRequest's context needs for an opened original and a parsed request.
async function geometryContext(image, parsed) {
  const held = lenses.get(image)
  const context = { photograph: frameSize(image), lensData: held?.data ?? null }
  const profile = parsed.lens.enabled ? parsed.lens.profile : null
  if (profile?.source === 'adobe')
    context.adobe = (profile.digest && held?.adobe.get(lensKey({ digest: profile.digest }))) || (profile.file && held?.adobe.get(lensKey({ file: profile.file }))) || null
  if (profile?.source === 'lensfun') {
    const lens = (await lensfunMaker(profile.maker)).find((l) => l.model === profile.model)
    if (lens) {
      const camera = findLensfunCamera((await lensfunBase()).cameras, { cameraMake: held?.data.make, cameraModel: held?.data.model })
      context.lensfun = (_maker, _model, shot) => lensfunModel(lens, camera, shot)
    }
  }
  return context
}

const lensErrorOf = (error) => (error instanceof LensUnavailableError ? new LensError('lens-unavailable', error.message) : error)

/// The part of the turned photograph that has pixels after a request's lens correction, as a
/// polygon of turned-photograph fractions, for "Keep photo in frame".
export async function validRegion(image, request) {
  const parsed = parseEngineRequest(request)
  try {
    const inputs = geometryInputs(parsed, await geometryContext(image, parsed))
    if (!inputs) return [[0, 0], [1, 0], [1, 1], [0, 1]]
    return regionWithPixels({ crop: inputs.crop, lens: inputs.lens }, inputs)
  } catch (error) {
    throw lensErrorOf(error)
  }
}

/// The white the camera recorded for a raw original, as CIE 1931 { x, y }, or null (any other
/// original, or a raw that records none). immich-render's `GET /original` reports the same.
export const asShotWhite = (image) =>
  image?.asShotWhite ? { x: image.asShotWhite[0], y: image.asShotWhite[1] } : null

/// The EXIF orientation, 1 to 8, the decode applied to make an opened original's photograph, as
/// GET /original's `orientation` (README.md, "What the hosts report and serve for geometry").
export const orientation = (image) => (Number.isInteger(image?.orientation) && image.orientation >= 1 && image.orientation <= 8 ? image.orientation : 1)

/// A render session. `onGpuReady(available)` is called once its developer's GPU warm-up has ended:
/// with true when the GPU took over (frames drawn on the CPU until then are worth drawing again),
/// false when frames stay on the CPU. `onGpuProgress({ completed, total, label })` follows the
/// warm-up as it compiles.
export const createSession = ({ onGpuReady, onGpuProgress, onSample } = {}) => {
  const session = new RenderSession()
  if (onGpuReady) session.onRendererReady = onGpuReady
  if (onGpuProgress) session.onWarmupProgress = onGpuProgress
  // A presented frame's sample, once read back: { tag, pixels, width, height }.
  if (onSample) session.onSample = onSample
  return session
}

/// Has the session's developer draw renders asked to `present` on the GPU. Without `canvas`, the
/// developer draws on a canvas of its own and each presented render brings its frame, whole, as an
/// ImageBitmap (`bitmap`), for a page canvas's bitmaprenderer to show at once; with `canvas` (an
/// OffscreenCanvas from a page canvas's transferControlToOffscreen), it draws into that. Resolves
/// whether it took it.
export const presentTo = (session, canvas = null) => session.presentTo(canvas)

/// Ends a session the caller is done with: its developer and its worker stop, and what it held of
/// the originals it rendered is let go. A session is never freed otherwise, since its developer's
/// worker keeps it reachable. Resolves once the session has stopped; it is not to be rendered with
/// again.
export const disposeSession = (session) => session.dispose()

/// The size, in pixels, of an opened original's full-size render for `request`: its crop's frame
/// (README.md, "Version 4: geometry"), or without one the photograph. A `region` is in this frame.
export function frameSize(image, request = null) {
  const photograph = { width: image.naturalWidth || image.width, height: image.naturalHeight || image.height }
  if (!request) return photograph
  const { crop } = parseEngineRequest(request)
  const turned = crop.enabled && crop.quarterTurns % 2 ? { width: photograph.height, height: photograph.width } : photograph
  const frame = cropFrame(crop, turned.width, turned.height)
  return { width: Math.max(1, frame.pixelWidth), height: Math.max(1, frame.pixelHeight) }
}

/// A film's own halation in the Effects panel's numbers (`effects.halation`), from its pack, for
/// the panel to start from: { amount, radius, colour }.
export async function filmHalation(stockId) {
  if (!/^[a-z0-9-]+$/.test(stockId)) throw new Error(`Unknown film ${stockId}.`)
  const pack = await loadPack(assetUrl(`packs/${stockId}.pack`))
  return halationOf(pack.configuration, CONFIG, Math.min(pack.width, pack.height))
}

// The scene pass's worker, started on first use and kept.
let sceneWorker = null
const sceneReplies = []
const sendToWorker = (message, transfer) => {
  if (!sceneWorker) {
    sceneWorker = new Worker(new URL('./scene-pass-worker.js', import.meta.url), { type: 'module' })
    sceneWorker.onmessage = ({ data }) => sceneReplies.shift()?.(data)
    sceneWorker.onerror = (event) => {
      event.preventDefault()
      for (const reply of sceneReplies.splice(0)) reply({ error: 'The scene pass worker could not run.' })
      sceneWorker = null
    }
  }
  return new Promise((resolve) => {
    sceneReplies.push(resolve)
    sceneWorker.postMessage({ ...message, moduleURL: assetUrl('immich/detail.mjs') }, transfer)
  })
}
const scenePass = createScenePass(sendToWorker, decodeRGBA)
const geometryPass = createGeometryPass(sendToWorker, decodeRGBA)

const profiles = createCameraProfiles(applyProfile)

/**
 * Gives an opened original the blob immich-render's `GET /profile` served for it and `name`, so
 * renders whose request names that profile can use it. Throws a CameraProfileError for a name the
 * engine does not know or an original that is not a camera raw. Setting a blob again replaces it.
 */
export const setCameraProfile = (image, name, blob) => profiles.set(image, name, blob)

function applyProfile(image, name, blob) {
  const { data, colors } = image.raw
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('../fotufilm/web/src/camera-profile-worker.js', import.meta.url), { type: 'module' })
    const finish = (error, pixels) => {
      worker.terminate()
      if (error) reject(error)
      else resolve(withCameraProfile(image, pixels).then(({ image }) => image))
    }
    worker.onerror = (event) => {
      event.preventDefault()
      finish(new Error('The camera profile worker could not run.'))
    }
    worker.onmessage = ({ data: answer }) => {
      if (answer.refused) finish(new CameraProfileError('profile-invalid', name, `${name}: ${answer.refused}`))
      else if (answer.error) finish(new Error(answer.error))
      else if (answer.pixels instanceof Float32Array && answer.pixels.length === data.length) finish(null, answer.pixels)
      else finish(new Error('The camera profile worker returned invalid pixels.'))
    }
    worker.postMessage({
      pixels: data,
      colors,
      blob,
      matrix: image.cameraColour.matrix,
      neutral: image.cameraColour.neutral,
      decoderURL: assetUrl('raw/decoder.mjs'),
    })
  })
}

/// Develops an opened original with an engine request, its long edge at most `maxEdge`. Returns
/// the rendered canvas (Display P3 where the browser supports it), its RGBA8 pixels and which
/// developer ran: 'webgpu', or the CPU's 'simd' (or 'reference'). With `bitDepth: 16` the pixels
/// are RGBA16 Display P3, rounded rather than dithered (as immich-render's), and there is no
/// canvas. With `region` ({ x, y, width, height } in the frame at `scale`, 1 by default, which is
/// the full-size frame, `frameSize`), only that part of the render at that scale (`maxEdge` is then
/// not read): the 1:1 view, and a zoomed preview. A region whose grid stages (clarity, dehaze,
/// halation) need the whole frame rejects with an error whose `wholeFrame` is true. A request
/// that breaks the schema rejects with an EngineRequestError naming the field; one naming a camera
/// profile this original has no usable blob for, with a CameraProfileError. An 8-bit render is in the
/// colour space a page canvas shows (sRGB where it has no Display P3, as in Firefox), or
/// `colorSpace` if given; the developer encodes sRGB itself, so its clipped highlights differ from
/// Display P3 converted afterwards. The result names its colour space (`colorSpace`). With `present`,
/// a plain 8-bit preview the WebGPU developer can draw is drawn into the session's canvas
/// (`presentTo`) on the GPU instead: the result's `presented` is the frame's sample size, it has no
/// canvas and no pixels, and it is done once drawn. The frame's small sample (512 px on the long edge
/// at most) comes after, to the session's `onSample` with the result's `sampleTag`; `sample: false`
/// (a drag's frames) reads none back. `drag: true` (a drag's frames) draws a frame of the canvas's
/// shape scaled into it rather than resizing the canvas, which would clear it.
export async function render(session, image, request, { maxEdge = 1600, onProgress, bitDepth = 8, region = null, scale = 1, colorSpace, present = false, sample = true, drag = false } = {}) {
  // Marks for the darkroom's latency spec (render-session.js marks its stages between them).
  globalThis.performance?.mark?.('engine:render', { detail: { region: !!region, maxEdge } })
  try {
    if (!(scale > 0 && scale <= 1)) throw new RangeError('The scale must be more than 0 and at most 1.')
    const space = bitDepth === 16 ? 'display-p3' : (colorSpace ?? pageCanvasColorSpace())
    return await renderMarked(session, image, request, { maxEdge, onProgress, bitDepth, region, scale, colorSpace: space, present, sample, drag })
  } finally {
    globalThis.performance?.mark?.('engine:returned', { detail: { region: !!region } })
  }
}

async function renderMarked(session, image, request, { maxEdge, onProgress, bitDepth, region, scale, colorSpace, present, sample, drag }) {
  const parsed = parseEngineRequest(request)
  const { cameraProfile } = parsed
  const full = frameSize(image, request)
  let edit, inputs
  try {
    const context = await geometryContext(image, parsed)
    ;({ edit } = fotufilmRequest(request, 'browser', {
      ...context,
      maxEdge: region ? (scale < 1 ? Math.round(Math.max(full.width, full.height) * scale) : undefined) : maxEdge,
    }))
    inputs = geometryInputs(parsed, context)
  } catch (error) {
    throw lensErrorOf(error)
  }
  const plan = edit.immich.geometry
  const scaled = (size) => ({ width: Math.max(1, Math.round(size.width * scale)), height: Math.max(1, Math.round(size.height * scale)) })
  // A region is of the frame at `scale`: the geometry stage's own size for it, or the photograph's scaled.
  const frame = !region || scale === 1
    ? full
    : plan && inputs ? geometryPlan({ crop: inputs.crop, lens: inputs.lens }, { ...inputs, scale }).output : scaled(full)
  if (region && !(['x', 'y', 'width', 'height'].every((k) => Number.isSafeInteger(region[k]))
      && region.x >= 0 && region.y >= 0 && region.width >= 1 && region.height >= 1
      && region.x + region.width <= frame.width && region.y + region.height <= frame.height))
    throw new RangeError(`The region must be whole pixels inside the ${frame.width} × ${frame.height} frame.`)
  // With geometry, the photograph is prepared at the frame's scale and the stage makes the frame.
  const photograph = region ? scaled(frameSize(image)) : frameSize(image)
  const geometry = plan && inputs
    ? {
        photograph,
        planFor: (at) => geometryPlan({ crop: inputs.crop, lens: inputs.lens }, { ...inputs, scale: region ? at * scale : at }),
        run: geometryPass,
      }
    : null
  const source = cameraProfile ? await profiles.profiled(image, cameraProfile) : image
  const photographEdge = geometry && !region ? Math.round(Math.max(photograph.width, photograph.height) * plan.inputScale) : null
  const result = await session.render({
    image: source,
    edit,
    stock: edit.stock,
    maxEdge: region ? Math.max(photograph.width, photograph.height, frame.width, frame.height) : photographEdge ?? maxEdge,
    viewport: region ? { width: frame.width, height: frame.height, region } : null,
    comparison: false,
    encode: false,
    colorSpace,
    bitDepth,
    onProgress,
    scenePass,
    geometry,
    present: present && !region,
    sample,
    drag,
  })
  if (!result) throw Object.assign(new Error('The render was superseded.'), { superseded: true })
  if (result.presented)
    return {
      canvas: null,
      presented: { width: result.width, height: result.height },
      // No pixels: the frame's sample comes after it, to the session's onSample, with this tag.
      sampleTag: result.sampleTag,
      // The frame itself, whole, when presentTo was given no canvas: shown with transferFromImageBitmap.
      bitmap: result.bitmap ?? null,
      pixels: result.printPixels,
      width: result.printWidth,
      height: result.printHeight,
      backend: result.backend,
      colorSpace,
    }
  if (bitDepth === 16)
    return { canvas: null, pixels: result.pixels, width: result.width, height: result.height, backend: result.backend, colorSpace }
  return {
    canvas: result.canvas,
    pixels: result.printPixels,
    width: result.printWidth,
    height: result.printHeight,
    backend: result.backend,
    colorSpace,
  }
}
