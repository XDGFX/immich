// Immich fork: the browser engine's entry for the web app. engine/scripts/bundle-web.sh bundles
// it with Fotufilm's browser engine (engine/fotufilm/web) into web/static/engine, which the web
// app loads at runtime (web/src/lib/engine/engine.ts). Developing runs in workers; the path it took
// (WebGPU or the CPU's wasm SIMD) is logged to the console and returned with each render.
import { assetUrl, decodeRGBA, loadPack } from '../fotufilm/web/src/engine.js'
import { CONFIG } from '../fotufilm/web/src/engine-constants.js'
import { isRawFile } from '../fotufilm/web/src/media-types.js'
import { importPhoto } from '../fotufilm/web/src/photo-import.js'
import { importRaw, withCameraProfile } from '../fotufilm/web/src/raw-import.js'
import { CameraProfileError, createCameraProfiles } from './camera-profiles.js'
import { filmHalation as halationOf } from './film-halation.js'
import { createScenePass } from './scene-pass.js'
import { RenderSession } from '../fotufilm/web/src/render-session.js'
import { loadStockIndex } from '../fotufilm/web/src/stock-index.js'
import {
  CAMERA_PROFILES,
  EngineRequestError,
  PROCESS_VERSIONS,
  REQUEST_VERSION,
  fotufilmRequest,
  parseEngineRequest,
} from '../request/engine-request.mjs'

/// 4: request version 3 (the remaining develop controls and the scene pass), `render` of a region
/// at full size, `frameSize`, `filmHalation`. 3 added camera profiles; 2 rendered the engine
/// request without them; 1 took Fotufilm's own edit.
export const ENGINE_API_VERSION = 4

export { CAMERA_PROFILES, CameraProfileError, EngineRequestError, PROCESS_VERSIONS, REQUEST_VERSION, parseEngineRequest }

/// The films this build carries: [{ id, name }].
export async function stocks() {
  return (await loadStockIndex()).map(({ id, name }) => ({ id, name }))
}

/// Decodes an original (camera raw, JPEG, PNG, TIFF, HEIF) into scene light.
export async function openOriginal(file, { onProgress } = {}) {
  const { image } = await (isRawFile(file) ? importRaw : importPhoto)(file, { onProgress })
  return image
}

/// The white the camera recorded for a raw original, as CIE 1931 { x, y }, or null (any other
/// original, or a raw that records none). immich-render's `GET /original` reports the same.
export const asShotWhite = (image) =>
  image?.asShotWhite ? { x: image.asShotWhite[0], y: image.asShotWhite[1] } : null

export const createSession = () => new RenderSession()

/// The size, in pixels, of an opened original's full-size render: the frame a `region` is in.
export const frameSize = (image) => ({
  width: image.naturalWidth || image.width,
  height: image.naturalHeight || image.height,
})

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
const scenePass = createScenePass((message, transfer) => {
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
}, decodeRGBA)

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
/// canvas. With `region` ({ x, y, width, height } in the full-size frame, `frameSize`), only that
/// part of the full-size render, at full size (`maxEdge` is then not read): the 1:1 view. A request
/// that breaks the schema rejects with an EngineRequestError naming the field; one naming a camera
/// profile this original has no usable blob for, with a CameraProfileError.
export async function render(session, image, request, { maxEdge = 1600, onProgress, bitDepth = 8, region = null } = {}) {
  const { cameraProfile } = parseEngineRequest(request)
  const { edit } = fotufilmRequest(request, 'browser')
  const source = cameraProfile ? await profiles.profiled(image, cameraProfile) : image
  const frame = frameSize(image)
  if (region && !(['x', 'y', 'width', 'height'].every((k) => Number.isSafeInteger(region[k]))
      && region.x >= 0 && region.y >= 0 && region.width >= 1 && region.height >= 1
      && region.x + region.width <= frame.width && region.y + region.height <= frame.height))
    throw new RangeError(`The region must be whole pixels inside the ${frame.width} × ${frame.height} frame.`)
  const result = await session.render({
    image: source,
    edit,
    stock: edit.stock,
    maxEdge: region ? Math.max(frame.width, frame.height) : maxEdge,
    viewport: region ? { width: frame.width, height: frame.height, region } : null,
    comparison: false,
    encode: false,
    colorSpace: 'display-p3',
    bitDepth,
    onProgress,
    scenePass,
  })
  if (!result) throw Object.assign(new Error('The render was superseded.'), { superseded: true })
  if (bitDepth === 16)
    return { canvas: null, pixels: result.pixels, width: result.width, height: result.height, backend: result.backend }
  return {
    canvas: result.canvas,
    pixels: result.printPixels,
    width: result.printWidth,
    height: result.printHeight,
    backend: result.backend,
  }
}
