// The crop's geometry (geometry.mjs) against immich-raw's Lightroom crop importer
// (LorinMuehlebach/immich-raw 425cee43, packages/xmp/src/crop.ts `lrCropToCrop`, which reads
// crs:CropLeft/Top/Right/Bottom/Angle as darktable's importer does): its centres and box sizes for
// three Lightroom crops, worked once from its code and kept here.
// Run: node --test engine/request/
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { GEOMETRY_FIELDS, cropFrame, frameToTurned, turnedToFrame } from './geometry.mjs'

const close = (a, b, tolerance = 1e-6) => assert.ok(Math.abs(a - b) <= tolerance, `${a} vs ${b}`)

/** What the importer does: Lightroom's corners are of the sensor's image; turn them clockwise `turns` quarter turns. */
const turnedCorner = (turns, x, y) => [[x, y], [1 - y, x], [1 - x, 1 - y], [y, 1 - x]][turns]

const LIGHTROOM = [
  // A Lightroom crop, the camera's quarter turns, the sensor's size, and immich-raw's answer in
  // turned-photograph pixels (its angle is the negative of CropAngle, in its own convention).
  { lr: { left: 0.1, top: 0.2, right: 0.8, bottom: 0.9, angle: 10 }, turns: 0, sensor: [6000, 4000], raw: { cx: 2700, cy: 2200, w: 4622.4074601186785, h: 2028.139362233075 } },
  { lr: { left: 0.08, top: 0.0766, right: 0.93, bottom: 0.95, angle: -3.56 }, turns: 1, sensor: [6000, 4000], raw: { cx: 1946.8000000000002, cy: 3030, w: 3803.536600320503, h: 4873.227912792749 } },
  { lr: { left: 0.3, top: 0.1, right: 0.6, bottom: 0.85, angle: 25 }, turns: 2, sensor: [5184, 3888], raw: { cx: 2851.2000000000003, cy: 2041.2, w: 2641.844721635278, h: 1985.537586339735 } },
]

test('Lightroom’s crop through our frame gives immich-raw’s centre and size: corners, not edges', () => {
  for (const { lr, turns, sensor, raw } of LIGHTROOM) {
    const [W, H] = turns % 2 ? [sensor[1], sensor[0]] : sensor
    const [left, top] = turnedCorner(turns, lr.left, lr.top)
    const [right, bottom] = turnedCorner(turns, lr.right, lr.bottom)
    const frame = cropFrame({ enabled: true, left, top, right, bottom, angle: lr.angle }, W, H)
    close(frame.cx, raw.cx)
    close(frame.cy, raw.cy)
    close(frame.width, raw.w)
    close(frame.height, raw.h)
    // The corners themselves are the frame's corners.
    const corners = [frameToTurned(frame, 0, 0), frameToTurned(frame, 1, 1), frameToTurned(frame, 1, 0), frameToTurned(frame, 0, 1)]
    const wanted = [[left * W, top * H], [right * W, bottom * H]]
    for (const [x, y] of wanted) assert.ok(corners.some(([cx, cy]) => Math.abs(cx - x) < 1e-6 && Math.abs(cy - y) < 1e-6))
  }
})

test('a positive angle turns the frame clockwise over the photograph (y down): its top edge runs down to the right', () => {
  const frame = cropFrame({ enabled: true, left: 0.2, top: 0.2, right: 0.8, bottom: 0.8, angle: 10 }, 1000, 1000)
  const [x0, y0] = frameToTurned(frame, 0, 0), [x1, y1] = frameToTurned(frame, 1, 0)
  assert.ok(x1 > x0 && y1 > y0)
})

test('frame and turned photograph convert both ways; no crop is the whole photograph', () => {
  const frame = cropFrame({ enabled: true, left: 0.13, top: 0.05, right: 0.9, bottom: 0.7, angle: -17 }, 4000, 3000)
  for (const [s, t] of [[0, 0], [0.3, 0.8], [1, 1]]) {
    const [s2, t2] = turnedToFrame(frame, ...frameToTurned(frame, s, t))
    close(s2, s)
    close(t2, t)
  }
  const whole = cropFrame({ enabled: true, left: 0, top: 0, right: 1, bottom: 1, angle: 0 }, 4000, 3000)
  assert.deepEqual([whole.pixelWidth, whole.pixelHeight, whole.cx, whole.cy], [4000, 3000, 2000, 1500])
})

test('the plan’s fields are Geometry.h’s, in its order (the browser adapter passes eighteen)', () => {
  const header = readFileSync(new URL('../fotufilm/Sources/FotufilmHalide/Immich/Geometry.h', import.meta.url), 'utf8')
  const body = header.slice(header.indexOf('enum GeometryField'), header.indexOf('kGeometryFieldCount'))
  const names = [...body.matchAll(/\bk([A-Z][A-Za-z0-9]*)/g)].map(([, name]) => name[0].toLowerCase() + name.slice(1))
  assert.deepEqual(names, GEOMETRY_FIELDS)
  assert.equal(GEOMETRY_FIELDS.length, 18)
})

test('the part with pixels: the whole rectangle without a lens; inside it where a correction pulls the corners in', async () => {
  const { validRegion } = await import('./geometry.mjs')
  const { dngWarpModel, lensTable } = await import('./lens-model.mjs')
  const { parseEngineRequest } = await import('./engine-request.mjs')
  const { crop, lens } = parseEngineRequest({ lens: { builtIn: true } })
  const photograph = { width: 400, height: 300 }
  assert.deepEqual(validRegion({ crop, lens }, { photograph }), [[0, 0], [1, 0], [1, 1], [0, 1]])
  // A warp whose source radius grows past the corrected one (1.1 at the corner) reaches outside
  // the original near the corners: the part with pixels stops short of them.
  const model = dngWarpModel({ width: 400, height: 300, centre: [0.5, 0.5], planes: [[1, 0.1, 0, 0]] })
  const region = validRegion({ crop, lens }, { photograph, model, table: lensTable(model, lens) })
  assert.equal(region.length, 180)
  const corner = region.reduce((best, p) => (Math.hypot(p[0] - 0.5, p[1] - 0.5) > Math.hypot(best[0] - 0.5, best[1] - 0.5) ? p : best))
  assert.ok(Math.hypot(corner[0] - 0.5, corner[1] - 0.5) < Math.hypot(0.5, 0.5) - 0.01)
  for (const [u, v] of region) assert.ok(u >= -1e-9 && u <= 1 + 1e-9 && v >= -1e-9 && v <= 1 + 1e-9)
})
