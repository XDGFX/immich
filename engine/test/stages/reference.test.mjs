// The second implementation (reference.mjs) against closed forms, so its expected values for
// cases.mjs are worth trusting. Runs without Docker.
// Run: node --test engine/test/stages/
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseEngineRequest } from '../../request/engine-request.mjs'
import { BANDS, BAND_CENTRES, CURVE_SAMPLES, SLOTS, curveTables, detailParameters, kernelSlots } from '../../request/immich-controls.mjs'
import { bandWeights, blur, calibrate, finish, hsl, hueOf, scenePass, splitToning, toneCurve, vignette } from './reference.mjs'
import { gamutPath, srgbDecode, srgbEncode } from './samples.mjs'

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

test('HSL hue keeps every colour’s luminance and stays finite, continuous and above its floor', () => {
  for (const amount of [100, -100, 60]) {
    const slots = slotsFor({ hsl: { hue: Object.fromEntries(BANDS.map((b) => [b, amount])) } })
    const path = gamutPath(), out = path.map((rgb) => hsl(slots, rgb))
    out.forEach((rgb, i) => {
      assert.ok(rgb.every(Number.isFinite), `${path[i]}`)
      near(luma(rgb), luma(path[i]), 1e-12, `${path[i]}`)
      assert.ok(Math.min(...rgb) >= Math.min(0, ...path[i]) - 1e-12, `${path[i]} gives ${rgb}`)
      // Lipschitz: no step moves the output more than ten times as far as it moved the input.
      if (i) near(rgb, out[i - 1], 10 * Math.hypot(...path[i].map((v, c) => v - path[i - 1][c])), `${path[i - 1]} to ${path[i]}`)
    })
  }
  // The review's cases: deep blues turned +100 and a red turned −100 neither blow up nor jump.
  const blue = slotsFor({ hsl: { hue: { blue: 100 } } }), red = slotsFor({ hsl: { hue: { red: -100 } } })
  for (const t of [0.03, 0.021, 0.015]) assert.ok(hsl(blue, [t, t, 1]).every((v) => v >= 0 && v <= 1), `${t}`)
  assert.ok(hsl(red, [1, 0.05, 0.05]).every((v) => v >= 0 && v <= 1))
})

test('the tone curve goes through its points, falling ones included', () => {
  for (const rgb of [[[0, 0], [64, 120], [128, 60], [192, 200], [255, 255]], [[0, 255], [255, 0]], [[0, 30], [90, 200], [255, 40]]]) {
    const slots = slotsFor({ curve: { point: { rgb } } })
    for (const [x, y] of rgb) near(curveAt(slots, x / 255), y / 255, 0.1 / 255, `${x}`)
  }
})

/** The tone curve on a grey, read back in encoded values. */
const curveAt = (slots, encoded) => {
  const v = srgbDecode(encoded)
  return srgbEncode(toneCurve(slots, [v, v, v])[1])
}

test('the parametric curve raises (or lowers) its regions only, and keeps black and white', () => {
  for (const sign of [1, -1]) {
    const table = curveTables(parseEngineRequest({ curve: { parametric: { shadows: 80 * sign, darks: 60 * sign, lights: 70 * sign, highlights: 90 * sign } } }).curve)[0]
    table.forEach((v, i) => assert.ok(sign * (v - i / (CURVE_SAMPLES - 1)) >= -1e-12, `${i}`))
    assert.ok(table.some((v, i) => Math.abs(v - i / (CURVE_SAMPLES - 1)) > 0.02))
    near([table[0], table[CURVE_SAMPLES - 1]], [0, 1], 1e-12)
  }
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

test('sharpening moves light by at most its amount in stops, even beside clipped black', () => {
  const width = 30, height = 20
  const rgba = new Float64Array(width * height * 4).map((_, i) => (i % 4 === 3 ? 1 : (Math.floor(i / 4) * 7) % 3 === 0 ? 0 : 0.001 + 0.0005 * (i % 4)))
  const out = scenePass(rgba, width, height, 1, values({ sharpening: { amount: 150, detail: 100 } }))
  rgba.forEach((v, i) => i % 4 !== 3 && v > 0 && assert.ok(Math.abs(Math.log2(out[i] / v)) <= 1.5 + 1e-9, `${i}: ${v} to ${out[i]}`))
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
