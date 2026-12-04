// Immich fork: the browser engine's entry for the web app. engine/scripts/bundle-web.sh bundles
// it with Fotufilm's browser engine (engine/fotufilm/web) into web/static/engine, which the web
// app loads at runtime (web/src/lib/utils/engine.ts). Developing runs in workers; the path it took
// (WebGPU or the CPU's wasm SIMD) is logged to the console and returned with each render.
import { defaultEdit } from '../fotufilm/web/src/editor-state.js'
import { isRawFile } from '../fotufilm/web/src/media-types.js'
import { importPhoto } from '../fotufilm/web/src/photo-import.js'
import { importRaw } from '../fotufilm/web/src/raw-import.js'
import { RenderSession } from '../fotufilm/web/src/render-session.js'
import { loadStockIndex } from '../fotufilm/web/src/stock-index.js'

export const ENGINE_API_VERSION = 1

/// The films this build carries: [{ id, name }].
export async function stocks() {
  return (await loadStockIndex()).map(({ id, name }) => ({ id, name }))
}

/// An edit with only a film chosen (null: no film), as Fotufilm's editor starts one. Its JSON is
/// also the `edit` a render request to the Linux host library takes.
export const filmEdit = (stock) => defaultEdit(stock)

/// Decodes an original (camera raw, JPEG, PNG, TIFF, HEIF) into scene light.
export async function openOriginal(file, { onProgress } = {}) {
  const { image } = await (isRawFile(file) ? importRaw : importPhoto)(file, { onProgress })
  return image
}

export const createSession = () => new RenderSession()

/// Develops an opened original with an edit, its long edge at most `maxEdge`. Returns the
/// rendered canvas (Display P3 where the browser supports it), its RGBA8 pixels and which
/// developer ran: 'webgpu', or the CPU's 'simd' (or 'reference').
export async function render(session, image, edit, { maxEdge = 1600, onProgress } = {}) {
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
