// The browser's geometry stage at its seam with the worker (geometry-pass.js), against a fake worker
// that does the stage's arithmetic for a pure crop (an offset copy): every tile is read from only
// the part of the photograph it needs, and the tiles make the frame.
// Run: node --test engine/web/
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseEngineRequest } from '../request/engine-request.mjs'
import { GEOMETRY_FIELDS, geometryPlan } from '../request/geometry.mjs'
import { createGeometryPass } from './geometry-pass.js'

function photograph(width, height) {
  const data = new Float32Array(width * height * 4).map((_, i) => (i % 4 === 3 ? 1 : i % 9973))
  return {
    width, height, reads: [],
    read(x, y, w, h) {
      this.reads.push({ x, y, w, h })
      const out = new Float32Array(w * h * 4)
      for (let r = 0; r < h; r++) out.set(data.subarray(((y + r) * width + x) * 4, ((y + r) * width + x + w) * 4), r * w * 4)
      return Promise.resolve(out)
    },
    at: (x, y) => data.subarray((y * width + x) * 4, (y * width + x) * 4 + 4),
  }
}

/** A worker whose stage is the plan's affine with nearest sampling: enough for a crop's offset copy. */
const worker = async ({ pixels, ix, iy, iw, ih, ox, oy, ow, oh, values }) => {
  const v = Object.fromEntries(GEOMETRY_FIELDS.map((f, i) => [f, values[i]]))
  const out = new Float32Array(ow * oh * 4)
  for (let y = 0; y < oh; y++)
    for (let x = 0; x < ow; x++) {
      const u = x + ox + 0.5, w = y + oy + 0.5
      const px = Math.floor(v.affine0 + v.affine1 * u + v.affine2 * w) - ix, py = Math.floor(v.affine3 + v.affine4 * u + v.affine5 * w) - iy
      assert.ok(px >= 0 && py >= 0 && px < iw && py < ih, 'a tile read outside what it was handed')
      out.set(pixels.subarray((py * iw + px) * 4, (py * iw + px) * 4 + 4), (y * ow + x) * 4)
    }
  return { pixels: out }
}

test('a crop is the photograph’s pixels, tile by tile, each tile handed only what it reads', async () => {
  const photo = photograph(1500, 1100)
  const { crop, lens } = parseEngineRequest({ crop: { left: 0.2, top: 0.1, right: 0.9, bottom: 0.8 } })
  const plan = geometryPlan({ crop, lens }, { photograph: { width: 1500, height: 1100 } })
  const frame = await createGeometryPass(worker, (p) => p.slice())(photo, plan)
  assert.deepEqual([frame.width, frame.height], [1050, 770])
  for (const [x, y] of [[0, 0], [600, 513], [1049, 769]])
    assert.deepEqual(Array.from(frame.read(x, y, 1, 1)), Array.from(photo.at(300 + x, 110 + y)))
  // Tiles of 512: three across and two down, none read whole.
  assert.equal(photo.reads.length, 6)
  assert.ok(photo.reads.every((r) => r.w * r.h < 1500 * 1100 / 2))
})

test('a rectangle of the frame alone, and kept for the same plan', async () => {
  const photo = photograph(800, 600)
  const { crop, lens } = parseEngineRequest({ crop: { left: 0.25, right: 0.75 } })
  const plan = geometryPlan({ crop, lens }, { photograph: { width: 800, height: 600 } })
  const run = createGeometryPass(worker, (p) => p.slice())
  const part = await run(photo, plan, { x: 100, y: 200, width: 50, height: 40 })
  assert.deepEqual(Array.from(part.read(120, 210, 1, 1)), Array.from(photo.at(320, 210)))
  assert.throws(() => part.read(0, 0, 10, 10), /not run over this part/)
  assert.equal(await run(photo, plan, { x: 100, y: 200, width: 50, height: 40 }), part)
})
