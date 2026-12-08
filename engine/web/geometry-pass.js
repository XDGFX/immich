// Immich fork: the browser's geometry stage (engine/request/README.md, "Version 4: geometry"): the
// frame made from the photograph by one resample, in the same worker as the scene pass
// (scene-pass-worker.js, Immich/Geometry.h ahead of time), tile by tile, each tile handed only the
// part of the photograph it reads (geometry.mjs sourceBounds). No browser-only imports: tested in
// Node with a fake worker (geometry-pass.test.mjs).
import { sourceBounds } from '../request/geometry.mjs'

const TILE = 512

/**
 * `send(message, transfer)` and `decode` as scene-pass.js takes them. Returns
 * `run(photograph, plan, rect)`: resolves to the frame (`{ width, height, read(x, y, w, h) }`,
 * synchronous Float32 RGBA) of `plan` (geometry.mjs geometryPlan, at the photograph source's scale)
 * over `rect` of the frame (the whole frame when null). The last frame per photograph is kept for
 * the same plan and rect.
 */
export function createGeometryPass(send, decode) {
  const kept = new WeakMap()
  const ask = async (message, transfer = []) => {
    const reply = await send(message, transfer)
    if (reply.error) throw new Error(reply.error)
    return reply
  }
  async function frameOf(photograph, plan, rect) {
    const { width, height } = plan.output
    const area = rect ?? { x: 0, y: 0, width, height }
    const out = new Float32Array(area.width * area.height * 4)
    const values = Float32Array.from(plan.values), table = Float32Array.from(plan.table ?? [])
    for (let ty = area.y; ty < area.y + area.height; ty += TILE)
      for (let tx = area.x; tx < area.x + area.width; tx += TILE) {
        const tile = { x: tx, y: ty, width: Math.min(TILE, area.x + area.width - tx), height: Math.min(TILE, area.y + area.height - ty) }
        const b = sourceBounds(plan, tile)
        const pixels = decode(await photograph.read(b.x, b.y, b.width, b.height))
        const reply = await ask(
          { kind: 'geometry', pixels, ix: b.x, iy: b.y, iw: b.width, ih: b.height, ox: tile.x, oy: tile.y, ow: tile.width, oh: tile.height, values, table },
          [pixels.buffer],
        )
        for (let row = 0; row < tile.height; row++)
          out.set(reply.pixels.subarray(row * tile.width * 4, (row + 1) * tile.width * 4), ((tile.y - area.y + row) * area.width + (tile.x - area.x)) * 4)
      }
    return {
      width,
      height,
      // What was made: null for the whole frame.
      area: rect,
      // A read of the whole area hands back the same array, so a worker is sent it once.
      resident: true,
      read(x, y, w, h) {
        if (x < area.x || y < area.y || x + w > area.x + area.width || y + h > area.y + area.height)
          throw new Error('The geometry stage was not run over this part of the frame.')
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
  return function run(photograph, plan, rect = null) {
    const key = JSON.stringify([plan.values, plan.output, rect])
    const previous = kept.get(photograph)
    if (previous?.key === key) return previous.result
    const result = frameOf(photograph, plan, rect)
    kept.set(photograph, { key, result })
    result.catch(() => kept.get(photograph)?.result === result && kept.delete(photograph))
    return result
  }
}
