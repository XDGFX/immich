// Immich fork: the browser engine's entry for the web app. engine/scripts/bundle-web.sh bundles
// it with Fotufilm's browser engine (engine/fotufilm/web) into web/static/engine, which the web
// app loads at runtime (web/src/lib/engine/engine.ts). Developing runs in workers; the path it took
// (WebGPU or the CPU's wasm SIMD) is logged to the console and returned with each render.
import { assetUrl } from '../fotufilm/web/src/engine.js'
import { isRawFile } from '../fotufilm/web/src/media-types.js'
import { importPhoto } from '../fotufilm/web/src/photo-import.js'
import { importRaw, withCameraProfile } from '../fotufilm/web/src/raw-import.js'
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

/// 3: camera profiles (`setCameraProfile`, the request's `cameraProfile`). 2 rendered the engine
/// request without them; 1 took Fotufilm's own edit.
export const ENGINE_API_VERSION = 3

export { CAMERA_PROFILES, EngineRequestError, PROCESS_VERSIONS, REQUEST_VERSION, parseEngineRequest }

/**
 * A camera profile the engine cannot render. `code` is 'profile-unavailable' (no blob was set for
 * that profile on this original, or the original is not a camera raw) or 'profile-invalid' (the
 * blob was refused, `message` says why). The engine never falls back to Camera default.
 */
export class CameraProfileError extends Error {
  constructor(code, profile, message) {
    super(message)
    this.name = 'CameraProfileError'
    this.code = code
    this.profile = profile
  }
}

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

// Per opened original: the blobs set for it, and the one profiled copy of its samples kept.
const profiles = new WeakMap()

/**
 * Gives an opened original the blob immich-render's `GET /profile` served for it and `name`, so
 * renders whose request names that profile can use it. Throws a CameraProfileError for a name the
 * engine does not know or an original that is not a camera raw. Setting a blob again replaces it.
 */
export function setCameraProfile(image, name, blob) {
  if (!CAMERA_PROFILES.includes(name))
    throw new CameraProfileError('profile-unavailable', name, `${name} is not one of ${CAMERA_PROFILES.join(', ')}.`)
  // A colour raw as the native development decodes it: float scene light, with the matrix and
  // neutral the profile reads.
  if (!image?.raw || image.raw.colors !== 3 || !(image.raw.data instanceof Float32Array) || !image.cameraColour)
    throw new CameraProfileError('profile-unavailable', name, 'Only a colour camera raw takes a camera profile.')
  const bytes =
    blob instanceof ArrayBuffer
      ? blob.slice(0)
      : ArrayBuffer.isView(blob)
        ? blob.buffer.slice(blob.byteOffset, blob.byteOffset + blob.byteLength)
        : null
  if (!bytes) throw new TypeError('The camera profile blob must be an ArrayBuffer or a typed array.')
  const entry = profiles.get(image) ?? { blobs: new Map(), profiled: null }
  entry.blobs.set(name, bytes)
  if (entry.profiled?.name === name) entry.profiled = null
  profiles.set(image, entry)
}

function profiledImage(image, name) {
  const entry = profiles.get(image)
  const blob = entry?.blobs.get(name)
  if (!blob)
    return Promise.reject(
      new CameraProfileError('profile-unavailable', name, `No ${name} blob is set for this original (setCameraProfile).`),
    )
  // One profiled copy at a time: a full-size raw's samples are hundreds of megabytes.
  if (entry.profiled?.name !== name) entry.profiled = { name, image: applyProfile(image, name, blob) }
  const pending = entry.profiled.image
  pending.catch(() => entry.profiled?.image === pending && (entry.profiled = null))
  return pending
}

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
/// canvas. A request that breaks the schema rejects with an EngineRequestError naming the field;
/// one naming a camera profile this original has no usable blob for, with a CameraProfileError.
export async function render(session, image, request, { maxEdge = 1600, onProgress, bitDepth = 8 } = {}) {
  const { cameraProfile } = parseEngineRequest(request)
  const { edit } = fotufilmRequest(request, 'browser')
  const source = cameraProfile ? await profiledImage(image, cameraProfile) : image
  const result = await session.render({
    image: source,
    edit,
    stock: edit.stock,
    maxEdge,
    comparison: false,
    encode: false,
    colorSpace: 'display-p3',
    bitDepth,
    onProgress,
  })
  if (!result) throw new Error('The render was superseded.')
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
