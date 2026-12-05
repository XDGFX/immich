// The second implementation (reference.mjs) against closed forms, so its expected values for
// cases.mjs are worth trusting. Runs without Docker.
// Run: node --test engine/test/stages/
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseEngineRequest } from '../../request/engine-request.mjs'
import { BAND_CENTRES, SLOTS, detailParameters, kernelSlots } from '../../request/immich-controls.mjs'
import { bandWeights, blur, calibrate, finish, hsl, hueOf, scenePass, splitToning, vignette } from './reference.mjs'

const near = (a, b, tolerance, label = '') =>
  [a].flat().forEach((v, i) => assert.ok(Math.abs(v - [b].flat()[i]) <= tolerance, `${label} ${a} against ${b}`))
const slotsFor = (request) => {
  const slots = new Array(SLOTS.count).fill(0)
  kernelSlots(parseEngineRequest(request), parseEngineRequest({})).forEach((v, i) => (slots[14 + i] = v))
  return slots
}
const P3 = [0.2289746, 0.6917385, 0.0792869]
const luma = (rgb) => rgb.reduce((s, v, i) => s + v * P3[i], 0)

test('band weights are 1 at a centre, and the two either side of any hue sum to 1', () => {
  BAND_CENTRES.forEach((centre, k) => near(bandWeights(centre)[k], 1, 1e-12))
  for (let hue = 0; hue < 360; hue += 7.3) near(bandWeights(hue).reduce((s, w) => s + w, 0), 1, 1e-12, `${hue}`)
})

test('HSL: red’s hue +100 turns pure red 30° toward yellow; greys never move', () => {
  const slots = slotsFor({ hsl: { hue: { red: 100 } } })
  const { hue } = hueOf(hsl(slots, [1, 0, 0]))
  near(hue, 30, 0.5)
  for (const grey of [0, 0.18, 1, 3]) near(hsl(slotsFor({ hsl: { saturation: { red: 100 }, luminance: { blue: 100 } } }), [grey, grey, grey]), [grey, grey, grey], 1e-12)
  // Saturation −100 on a band leaves its centre's colour grey at the same luminance.
  const grey = hsl(slotsFor({ hsl: { saturation: { green: -100 } } }), [0.1, 0.6, 0.1])
  near(grey[0], grey[1], 1e-12)
  near(luma(grey), luma([0.1, 0.6, 0.1]), 1e-12)
})

test('split toning keeps a grey’s luminance and tints it', () => {
  const slots = slotsFor({ splitToning: { shadowHue: 220, shadowSaturation: 80, highlightHue: 40, highlightSaturation: 80 } })
  for (const g of [0.02, 0.2, 0.8]) {
    const out = splitToning(slots, [g, g, g])
    near(luma(out), g, 1e-12)
    assert.ok(out[0] !== out[2])
  }
})

test('calibration keeps greys neutral above the shadows; the vignette leaves the centre alone', () => {
  const slots = slotsFor({ calibration: { redHue: 80, greenSaturation: -60, blueHue: -40 } })
  near(calibrate(slots, [0.5, 0.5, 0.5]), [0.5, 0.5, 0.5], 1e-12)
  const v = slotsFor({ vignette: { amount: -80 } })
  near(vignette(v, [0.4, 0.3, 0.2], 319.5, 199.5, 640, 400), [0.4, 0.3, 0.2], 1e-9)
  assert.ok(vignette(v, [0.4, 0.3, 0.2], 0, 0, 640, 400)[0] < 0.2)
})

test('every finishing stage at its default is the identity', () => {
  const slots = slotsFor({})
  for (const rgb of [[0.3, 0.2, 0.1], [1.5, -0.1, 0.4]]) assert.deepEqual(finish(slots, rgb, 3, 4, 10, 10), rgb)
})

test('a Gaussian blur keeps a flat field and its total', () => {
  const flat = new Float64Array(30 * 20).fill(0.37)
  near(Array.from(blur(flat, 30, 20, 2.5)), Array.from(flat), 1e-12)
})

const values = (request) => detailParameters(parseEngineRequest(request), parseEngineRequest({}))
function field(width, height) {
  const rgba = new Float64Array(width * height * 4)
  for (let i = 0; i < width * height; i++) {
    const x = i % width, y = Math.floor(i / width)
    const light = 0.1 + 0.3 * (x / width) + ((x * 7 + y * 13) % 5) * 0.01 + (x > width / 2 ? 0.2 : 0)
    rgba.set([light * 1.2, light, light * 0.7, 1], 4 * i)
  }
  return rgba
}

test('the scene pass leaves a flat field alone, except dehaze', () => {
  const flat = new Float64Array(40 * 30 * 4).map((_, i) => (i % 4 === 3 ? 1 : [0.3, 0.25, 0.2][i % 4]))
  for (const request of [
    { noiseReduction: { luminance: 80, colour: 80 } }, { light: { texture: 90 } }, { light: { clarity: 90 } },
    { sharpening: { amount: 150, masking: 30 } }, { effects: { halation: { amount: 60, radius: 400 } } },
  ])
    near(Array.from(scenePass(flat, 40, 30, 1, values(request))), Array.from(flat), 1e-9, JSON.stringify(request))
})

test('the scene pass scales with the light: twice the light gives twice the result', () => {
  const rgba = field(48, 32), doubled = rgba.map((v, i) => (i % 4 === 3 ? v : 2 * v))
  for (const request of [
    { noiseReduction: { luminance: 60, colour: 60 } }, { light: { texture: 70, clarity: 60, dehaze: 50 } },
    { light: { dehaze: -50 } }, { sharpening: { amount: 100, masking: 20 } }, { effects: { halation: { amount: 40, radius: 300 } } },
  ]) {
    const once = scenePass(rgba, 48, 32, 1, values(request)), twice = scenePass(doubled, 48, 32, 1, values(request))
    once.forEach((v, i) => i % 4 !== 3 && near(twice[i], 2 * v, 1e-9, JSON.stringify(request)))
  }
})

test('colour noise reduction keeps every pixel’s Rec. 2020 luminance', () => {
  const rgba = field(40, 30)
  const out = scenePass(rgba, 40, 30, 1, values({ noiseReduction: { colour: 90 } }))
  const rec2020 = (p, i) => 0.2627 * p[4 * i] + 0.678 * p[4 * i + 1] + 0.0593 * p[4 * i + 2]
  for (let i = 0; i < 40 * 30; i++) near(rec2020(out, i), rec2020(rgba, i), 1e-12)
})

test('sharpening raises an edge’s contrast; negative texture lowers it', () => {
  const width = 40, height = 4
  const step = new Float64Array(width * height * 4).map((_, i) => (i % 4 === 3 ? 1 : Math.floor(i / 4) % width < 20 ? 0.1 : 0.4))
  const at = (rgba, x) => rgba[4 * (width + x) + 1]
  const sharp = scenePass(step, width, height, 1, values({ sharpening: { amount: 120, detail: 100 } }))
  assert.ok(at(sharp, 19) < 0.1 && at(sharp, 20) > 0.4)
  const soft = scenePass(step, width, height, 1, values({ light: { texture: -80 } }))
  assert.ok(at(soft, 19) > 0.1 && at(soft, 20) < 0.4)
})
