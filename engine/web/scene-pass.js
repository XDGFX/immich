// Immich fork: the browser's scene pass (engine/request/README.md, "The pipeline's order", step 3):
// our stages that read neighbouring pixels, run on a frame's scene before the render session
// develops it. The work is done in a worker by the same Halide graph the Linux host runs
// (scene-pass-worker.js); this module feeds it the frame: every row once for the grids, when a grid
// stage is on, then tiles, each grown by the pass's reach so its interior comes out as the whole
// frame's would. It has no browser-only imports and is tested in Node with a fake worker
// (scene-pass.test.mjs).
import { DETAIL_FIELDS } from '../request/immich-controls.mjs'

const ROWS = 64
const TILE = 512
const KEPT_GRIDS = 4
const DENOISED_KEPT = 3
const HALATION_RADIUS = DETAIL_FIELDS.indexOf('halationRadius')
// Noise reduction's values lead DETAIL_FIELDS, up to texture.
const NOISE_FIELDS = DETAIL_FIELDS.indexOf('texture')

/** A pass stopped because a newer pass of the same frame was asked for. */
export class ScenePassSuperseded extends Error {
  constructor() {
    super('A newer scene pass of this frame replaced this one.')
    this.name = 'ScenePassSuperseded'
    this.superseded = true
  }
}

/**
 * A grid stage (clarity, dehaze, halation) is on, and the frame was made for a region only
 * (`source.area`), so the grids' rows are not there to read.
 */
export class ScenePassNeedsWholeFrame extends Error {
  constructor() {
    super('A grid stage needs the whole frame, and this frame was made for a region only.')
    this.name = 'ScenePassNeedsWholeFrame'
    this.wholeFrame = true
  }
}

/**
 * `send(message, transfer)` posts a message to the pass's worker and resolves to its reply (one
 * reply a message, in order); `decode` turns what a source reads into linear Float32 RGBA of its
 * own (Fotufilm's decodeRGBA: a Float32 read is copied, 8-bit sRGB decoded). Returns
 * `run(source, values, { scale, rect, masks, scene })`, which resolves to a source of the frame's scene after the
 * pass (`{ width, height, read(x, y, w, h) }`, read synchronously, Float32 RGBA) covering `rect` (the
 * whole frame when null), or `source` itself when the pass has nothing to do. `values` are the
 * request's (edit.immich.detail), `masks` its masks (edit.immich.masks, null for none; the worker's
 * plan says whether the grids need the frame's rows), `scale` the render's pixels per pixel of the original,
 * `scene` a key of the frame's pixels before the pass (null: its grids are not kept). The last
 * result per source is kept for the same values and rect. A newer run on the same source stops an
 * older one that is still queued or running, between its messages to the worker, and the older one
 * rejects with a ScenePassSuperseded.
 */
export function createScenePass(send, decode) {
  const kept = new WeakMap()
  const newest = new WeakMap()
  let queue = Promise.resolve()
  // The frame and values whose plan and grids the worker holds, kept for its next region.
  let held = null
  const ask = async (message, transfer = []) => {
    const reply = await send(message, transfer)
    if (reply.error) throw new Error(reply.error)
    return reply
  }

  const planMessage = (values, scale, width, height, masks) =>
    ({ kind: 'plan', values: Float32Array.from(values), scale, width, height, masks: masks ? Float64Array.from(masks) : null })

  // Finished grids the worker keeps, by the scene they were read from (the caller's `scene`), its
  // size and scale, which grids and the halation radius: not by sharpening or noise reduction,
  // which the grids do not read. The oldest is forgotten past KEPT_GRIDS.
  const slots = new Map()
  let nextSlot = 0
  const gridsKey = (scene, width, height, scale, grids, values) =>
    scene == null || !grids ? null : JSON.stringify([scene, width, height, scale, grids, values[HALATION_RADIUS]])
  const useKept = async (key) => {
    const slot = key === null ? undefined : slots.get(key)
    if (slot === undefined) return false
    const { used } = await ask({ kind: 'use', slot })
    slots.delete(key)
    if (used) slots.set(key, slot)
    return used
  }
  const keep = async (key) => {
    const slot = nextSlot++
    await ask({ kind: 'keep', slot })
    slots.set(key, slot)
    for (const [oldest, gone] of slots) {
      if (slots.size <= KEPT_GRIDS) break
      slots.delete(oldest)
      await ask({ kind: 'drop', slot: gone })
    }
  }
  /** The frame's rows, every one in order, for the grids the plan needs; then they are blurred. */
  const feed = async (source, width, height, grids, live) => {
    if (grids)
      for (let top = 0; top < height; top += ROWS) {
        live()
        const rows = Math.min(ROWS, height - top)
        const pixels = decode(await source.read(0, top, width, rows))
        await ask({ kind: 'rows', pixels, top, rows }, [pixels.buffer])
      }
    live()
    await ask({ kind: 'finish' })
  }

  // The denoised scenes of the last few areas passed (the preview's frame, the loupe's region), by the
  // scene and everything noise reduction reads, so a change of anything after it starts from them.
  const denoisedKept = []
  const denoisedKey = (scene, width, height, scale, values, masks) =>
    scene == null ? null : JSON.stringify([scene, width, height, scale, values.slice(0, NOISE_FIELDS), masks])
  const covers = (outer, inner) =>
    inner.x >= outer.x && inner.y >= outer.y &&
    inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height
  /** `area` grown by `by` on every side, within the frame. */
  const grown = (area, by, width, height) => {
    const x = Math.max(0, area.x - by), y = Math.max(0, area.y - by)
    return { x, y, width: Math.min(width, area.x + area.width + by) - x, height: Math.min(height, area.y + area.height + by) - y }
  }
  /** The `part` of a frame's `area` held in `data`. */
  const cut = (data, area, part) => {
    const out = new Float32Array(part.width * part.height * 4)
    for (let row = 0; row < part.height; row++) {
      const from = ((part.y - area.y + row) * area.width + (part.x - area.x)) * 4
      out.set(data.subarray(from, from + part.width * 4), row * part.width * 4)
    }
    return out
  }
  /**
   * Each TILE of `area`, its input read `by` beyond it, through the worker's `kind` (with the
   * denoised scene of that input, `denoised(input's rectangle)`, when given), into one array.
   */
  const tiles = async (source, area, by, kind, live, denoised = null) => {
    const { width, height } = source
    const out = new Float32Array(area.width * area.height * 4)
    for (let ty = area.y; ty < area.y + area.height; ty += TILE)
      for (let tx = area.x; tx < area.x + area.width; tx += TILE) {
        live()
        const tw = Math.min(TILE, area.x + area.width - tx), th = Math.min(TILE, area.y + area.height - ty)
        const read = grown({ x: tx, y: ty, width: tw, height: th }, by, width, height)
        const input = decode(await source.read(read.x, read.y, read.width, read.height))
        const scene = denoised?.(read)
        const { pixels } = await ask(
          { kind, pixels: input, denoised: scene, x: read.x, y: read.y, width: read.width, height: read.height },
          scene ? [input.buffer, scene.buffer] : [input.buffer],
        )
        for (let row = 0; row < th; row++) {
          const from = ((ty - read.y + row) * read.width + (tx - read.x)) * 4
          out.set(pixels.subarray(from, from + tw * 4), ((ty - area.y + row) * area.width + (tx - area.x)) * 4)
        }
      }
    return out
  }

  async function pass(source, values, scale, rect, masks, scene, live) {
    const { width, height } = source
    const frame = JSON.stringify([values, scale, masks])
    let reach, noise
    live()
    if (held?.source.deref() === source && held.frame === frame) ({ reach, noise } = held)
    else {
      held = null
      let grids
      ;({ reach, grids, noise = 0 } = await ask(planMessage(values, scale, width, height, masks)))
      if (reach < 0) return source
      const key = gridsKey(scene, width, height, scale, grids, values)
      if (!(await useKept(key))) {
        const area = source.area
        if (grids && area && (area.x > 0 || area.y > 0 || area.width < width || area.height < height))
          throw new ScenePassNeedsWholeFrame()
        await feed(source, width, height, grids, live)
        if (key !== null) await keep(key)
      }
      held = { source: new WeakRef(source), frame, reach, noise }
    }
    const area = rect ?? { x: 0, y: 0, width, height }
    const key = noise > 0 ? denoisedKey(scene, width, height, scale, values, masks) : null
    let out
    if (key === null) out = await tiles(source, area, reach, 'run', live)
    else {
      // Noise reduction once for the area and what the later stages read around it, kept; then the rest.
      const fine = reach - noise
      const needed = grown(area, fine, width, height)
      let kept = denoisedKept.find((entry) => entry.key === key && covers(entry.area, needed))
      if (!kept) {
        kept = { key, area: needed, data: await tiles(source, needed, noise, 'denoise', live) }
        denoisedKept.unshift(kept)
        denoisedKept.length = Math.min(denoisedKept.length, DENOISED_KEPT)
      }
      out = await tiles(source, area, fine, 'run-from', live, (read) => cut(kept.data, kept.area, read))
    }
    return {
      width,
      height,
      // A read of the whole area hands back the same array, so a worker is sent it once.
      resident: true,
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

  /**
   * What a pass of a `width` × `height` frame of `scene` with these values would read around each
   * pixel (`reach`, negative when it has nothing to do), whether it needs the grids, and whether
   * they are kept (so a region of a frame made only around it can pass).
   */
  run.plan = (width, height, values, { scale, masks = null, scene = null }) => {
    const planned = (queue = queue.catch(() => {}).then(() => {
      // The worker then holds this plan, not the one kept for regions.
      held = null
      return ask(planMessage(values, scale, width, height, masks))
    }))
    return planned.then(({ reach, grids }) => {
      const key = gridsKey(scene, width, height, scale, grids, values)
      return { reach, grids: !!grids, kept: key !== null && slots.has(key) }
    })
  }

  /**
   * Reads every row of `rows` (a `{ width, height, read }` of the whole frame of `scene`, read in
   * order, a read may resolve later) into the grids these values need, and keeps them for passes
   * of that scene. Resolves once they are kept.
   */
  run.buildGrids = (rows, values, { scale, masks = null, scene }) =>
    (queue = queue.catch(() => {}).then(async () => {
      held = null
      const { width, height } = rows
      const { reach, grids } = await ask(planMessage(values, scale, width, height, masks))
      const key = gridsKey(scene, width, height, scale, grids, values)
      if (reach < 0 || key === null || slots.has(key)) return
      await feed(rows, width, height, grids, () => {})
      await keep(key)
    }))
  return run

  function run(source, values, { scale, rect = null, masks = null, scene = null }) {
    const key = JSON.stringify([values, scale, rect, masks])
    const previous = kept.get(source)
    if (previous?.key === key) return previous.result
    const asked = {}
    newest.set(source, asked)
    const live = () => {
      if (newest.get(source) !== asked) throw new ScenePassSuperseded()
    }
    // One pass at a time: the worker holds one plan.
    const result = (queue = queue.catch(() => {}).then(() => pass(source, values, scale, rect, masks, scene, live)))
    kept.set(source, { key, result })
    result.catch(() => kept.get(source)?.result === result && kept.delete(source))
    return result
  }
}
