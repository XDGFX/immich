// Lens data as one radial model (lens-model.mjs), against what Lightroom wrote and closed forms.
// Run: node --test engine/request/
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { LENS_SAMPLES, dngWarpModel, lensTable, rw2DistortionModel } from './lens-model.mjs'
import { parseEngineRequest } from './engine-request.mjs'

// A GH5 raw at 30 mm (5184 × 3888): its tag 0x0119, and the WarpRectilinear (three planes, centred)
// that Lightroom wrote into the DNG it made from that raw (Enhanced NR), which is Lightroom's own
// correction of that frame in numbers. Numbers only: no pixels and nothing personal.
const GH5 = { width: 5184, height: 3888 }
const TAG = [-5880, 4737, 139, 644, -69, -600, 563, -11263, -423, 590, 434, -45, 3240, 1090, 19858, -10069]
const LIGHTROOM = [
  [0.9820547713446856, 0.01197591823027988, 0.0021546202387376923, 0.0019766965593355224],
  [0.9816762743893764, 0.012498264278733906, 0.0018071652104829639, 0.0021746589091922175],
  [0.9816231768437623, 0.012918187322607189, 0.001853511321096235, 0.002172803559371772],
]

test('the GH5 tag by ExifTool’s formula lands within 0.031 px of Lightroom’s own warp of that frame (green), as Cal accepted', () => {
  const ours = rw2DistortionModel({ ...GH5, words: TAG })
  const lightroom = dngWarpModel({ ...GH5, centre: [0.5, 0.5], planes: LIGHTROOM })
  let worst = 0
  for (let r = 0; r <= Math.hypot(2592, 1944); r += 2) worst = Math.max(worst, Math.abs(ours.source(1, r) - lightroom.source(1, r)))
  // 0.031 px at the figure's precision (measured 0.03114); the ticket's 0.02 is finer than the tag (README "Version 4").
  assert.ok(worst <= 0.0312, `${worst} px`)
  // Without our unit (the half-diagonal alone), it misses by over half a pixel in the corners.
  const plain = rw2DistortionModel({ ...GH5, words: TAG.map((w, i) => (i === 2 ? 0 : w)) })
  assert.ok(Math.abs(plain.source(1, 3240) - lightroom.source(1, 3240)) > 0.5)
})

test('a tag that says correction is off gives no model', () => {
  assert.equal(rw2DistortionModel({ ...GH5, words: TAG.map((w, i) => (i === 7 ? w & ~0xf : w)) }), null)
})

test('a WarpRectilinear is its polynomial in the corner-normalised radius, off centre too', () => {
  const warp = dngWarpModel({ width: 2000, height: 1000, centre: [0.6, 0.45], planes: [[0.9, 0.1, 0, 0]] })
  const reach = Math.hypot(1200, 550) // the farthest corner from (1200, 450)
  assert.ok(Math.abs(warp.source(1, reach) - reach * 1.0) < 1e-9)
  assert.ok(Math.abs(warp.source(1, reach / 2) - (reach / 2) * (0.9 + 0.1 / 4)) < 1e-9)
})

test('the table: scales share out the correction; 0 is none; manual distortion bends the corners', () => {
  const lens = parseEngineRequest({}).lens
  const model = dngWarpModel({ ...GH5, centre: [0.5, 0.5], planes: LIGHTROOM })
  const full = lensTable(model, lens), none = lensTable(model, { ...lens, distortionScale: 0, chromaticAberrationScale: 0 })
  const half = lensTable(model, { ...lens, distortionScale: 50 })
  assert.equal(full.ratios.length, 3 * LENS_SAMPLES)
  for (let i = 0; i < LENS_SAMPLES; i++) {
    assert.ok(Math.abs(none.ratios[3 * i + 1] - 1) < 1e-12 && Math.abs(none.ratios[3 * i] - 1) < 1e-12)
    assert.ok(Math.abs(half.ratios[3 * i + 1] - (1 + full.ratios[3 * i + 1]) / 2) < 1e-12)
  }
  const bent = lensTable(model, { ...lens, distortionScale: 0, manualDistortion: 100 })
  assert.ok(Math.abs(bent.ratios[3 * (LENS_SAMPLES - 1) + 1] - 0.9) < 1e-12)
  assert.equal(lensTable(null, lens), null)
})

test('vignetting gains undo the attenuation, in stops by the scale', () => {
  const model = { width: 100, height: 100, centre: [50, 50], source: (_, r) => r, attenuation: () => 0.5, distortion: false, chromaticAberration: false, vignetting: true }
  const lens = parseEngineRequest({}).lens
  assert.ok(Math.abs(lensTable(model, lens).gains[10] - 2) < 1e-12)
  assert.ok(Math.abs(lensTable(model, { ...lens, vignettingScale: 200 }).gains[10] - 4) < 1e-12)
  assert.ok(Math.abs(lensTable(model, { ...lens, vignettingScale: 0 }).gains[10] - 1) < 1e-12)
})

test('the 0.031 px left is within the tag’s own precision: half a step of one word moves the corner further', () => {
  const ours = rw2DistortionModel({ ...GH5, words: TAG })
  const reach = Math.hypot(2592, 1944)
  for (const i of [4, 5, 8, 11]) {
    const moved = rw2DistortionModel({ ...GH5, words: TAG.map((w, j) => (j === i ? w + 0.5 : w)) })
    let most = 0
    for (let r = 0; r <= reach; r += 8) most = Math.max(most, Math.abs(moved.source(1, r) - ours.source(1, r)))
    assert.ok(most > 0.0312, `word ${i}: ${most} px`)
  }
})
