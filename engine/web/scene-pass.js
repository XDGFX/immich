// Immich fork: the browser's scene pass (engine/request/README.md, "The pipeline's order", step 3):
// our stages that read neighbouring pixels, run on a frame's scene before the render session
// develops it. The work is done in a worker by the same Halide graph the Linux host runs
// (scene-pass-worker.js); this module feeds it the frame: every row once for the grids, then tiles,
// each grown by the pass's reach so its interior comes out as the whole frame's would. It has no
// browser-only imports and is tested in Node with a fake worker (scene-pass.test.mjs).

const ROWS = 64
const TILE = 512

/**
 * `send(message, transfer)` posts a message to the pass's worker and resolves to its reply (one
 * reply a message, in order); `decode` turns what a source reads into linear Float32 RGBA of its
 * own (Fotufilm's decodeRGBA: a Float32 read is copied, 8-bit sRGB decoded). Returns `run(source, values, { scale, rect })`, which resolves to a
 * source of the frame's scene after the pass (`{ width, height, read(x, y, w, h) }`, read
 * synchronously, Float32 RGBA) covering `rect` (the whole frame when null), or `source` itself when
 * the pass has nothing to do. `values` are the request's (edit.immich.detail), `scale` the render's
 * pixels per pixel of the original. The last result per source is kept for the same values.
 */
export function createScenePass(send, decode) {
  const kept = new WeakMap()
  let queue = Promise.resolve()
  const ask = async (message, transfer = []) => {
    const reply = await send(message, transfer)
    if (reply.error) throw new Error(reply.error)
    return reply
  }

  async function pass(source, values, scale, rect) {
    const { width, height } = source
    const { reach } = await ask({ kind: 'plan', values: Float32Array.from(values), scale, width, height })
    if (reach < 0) return source
    for (let top = 0; top < height; top += ROWS) {
      const rows = Math.min(ROWS, height - top)
      const pixels = decode(await source.read(0, top, width, rows))
      await ask({ kind: 'rows', pixels, top, rows }, [pixels.buffer])
    }
    await ask({ kind: 'finish' })
    const area = rect ?? { x: 0, y: 0, width, height }
    const out = new Float32Array(area.width * area.height * 4)
    for (let ty = area.y; ty < area.y + area.height; ty += TILE)
      for (let tx = area.x; tx < area.x + area.width; tx += TILE) {
        const tw = Math.min(TILE, area.x + area.width - tx), th = Math.min(TILE, area.y + area.height - ty)
        const rx = Math.max(0, tx - reach), ry = Math.max(0, ty - reach)
        const rw = Math.min(width, tx + tw + reach) - rx, rh = Math.min(height, ty + th + reach) - ry
        const input = decode(await source.read(rx, ry, rw, rh))
        const { pixels } = await ask({ kind: 'run', pixels: input, x: rx, y: ry, width: rw, height: rh }, [input.buffer])
        for (let row = 0; row < th; row++) {
          const from = ((ty - ry + row) * rw + (tx - rx)) * 4
          out.set(pixels.subarray(from, from + tw * 4), ((ty - area.y + row) * area.width + (tx - area.x)) * 4)
        }
      }
    return {
      width,
      height,
      read(x, y, w, h) {
        if (x < area.x || y < area.y || x + w > area.x + area.width || y + h > area.y + area.height)
          throw new Error('The scene pass was not run over this part of the frame.')
        if (x === area.x && y === area.y && w === area.width && h === area.height) return out
        const part = new Float32Array(w * h * 4)
        for (let row = 0; row < h; row++) {
          const from = ((y - area.y + row) * area.width + (x - area.x)) * 4
          part.set(out.subarray(from, from + w * 4), row * w * 4)
        }
        return part
      },
    }
  }

  return function run(source, values, { scale, rect = null }) {
    const key = JSON.stringify([values, scale, rect])
    const previous = kept.get(source)
    if (previous?.key === key) return previous.result
    // One pass at a time: the worker holds one plan.
    const result = (queue = queue.catch(() => {}).then(() => pass(source, values, scale, rect)))
    kept.set(source, { key, result })
    result.catch(() => kept.get(source)?.result === result && kept.delete(source))
    return result
  }
}
