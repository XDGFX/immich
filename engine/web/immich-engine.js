// Immich fork: the browser engine's entry for the web app. engine/scripts/bundle-web.sh bundles
// it with Fotufilm's browser engine (engine/fotufilm/web) into web/static/engine, which the web
// app loads at runtime (web/src/lib/engine/engine.ts). Developing runs in workers; the path it took
// (WebGPU or the CPU's wasm SIMD) is logged to the console and returned with each render.
import { isRawFile } from '../fotufilm/web/src/media-types.js'
import { importPhoto } from '../fotufilm/web/src/photo-import.js'
import { importRaw } from '../fotufilm/web/src/raw-import.js'
import { RenderSession } from '../fotufilm/web/src/render-session.js'
import { loadStockIndex } from '../fotufilm/web/src/stock-index.js'
import {
  EngineRequestError,
  PROCESS_VERSIONS,
  REQUEST_VERSION,
  fotufilmRequest,
  parseEngineRequest,
} from '../request/engine-request.mjs'

/// 2: `render` takes the engine request (engine/request/README.md). 1 took Fotufilm's own edit.
export const ENGINE_API_VERSION = 2

export { EngineRequestError, PROCESS_VERSIONS, REQUEST_VERSION, parseEngineRequest }

/// The films this build carries: [{ id, name }].
export async function stocks() {
  return (await loadStockIndex()).map(({ id, name }) => ({ id, name }))
}

/// Decodes an original (camera raw, JPEG, PNG, TIFF, HEIF) into scene light.
export async function openOriginal(file, { onProgress } = {}) {
  const { image } = await (isRawFile(file) ? importRaw : importPhoto)(file, { onProgress })
  return image
}

export const createSession = () => new RenderSession()

/// Develops an opened original with an engine request, its long edge at most `maxEdge`. Returns
/// the rendered canvas (Display P3 where the browser supports it), its RGBA8 pixels and which
/// developer ran: 'webgpu', or the CPU's 'simd' (or 'reference'). A request that breaks the
/// schema rejects with an EngineRequestError naming the field.
export async function render(session, image, request, { maxEdge = 1600, onProgress } = {}) {
  const { edit } = fotufilmRequest(request, 'browser')
  const result = await session.render({
    image,
    edit,
    stock: edit.stock,
    maxEdge,
    comparison: false,
    encode: false,
    colorSpace: 'display-p3',
    onProgress,
  })
  if (!result) throw new Error('The render was superseded.')
  return {
    canvas: result.canvas,
    pixels: result.printPixels,
    width: result.printWidth,
    height: result.printHeight,
    backend: result.backend,
  }
}
