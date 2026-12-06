// The values our stages are handed (immich-controls.mjs), checked against closed forms.
// Run: node --test engine/request/
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseEngineRequest } from './engine-request.mjs'
import {
  BANDS, CURVE_SAMPLES, SLOTS, calibrationMatrix, curveTables, kernelSlots, parametricCurve, pointCurve, toningColour,
} from './immich-controls.mjs'

const close = (a, b, tolerance = 1e-12) => assert.ok(Math.abs(a - b) <= tolerance, `${a} vs ${b}`)
const slotsOf = (request) => kernelSlots(parseEngineRequest(request), parseEngineRequest({}))
const at = (slots, slot) => slots[slot - 14]

test('the slot block ends where Stages.h says (846 slots)', () => {
  assert.equal(SLOTS.count, 846)
  assert.equal(SLOTS.curve + 3 * CURVE_SAMPLES, SLOTS.hslOn)
})

test('a point curve passes through its points and is held flat past its ends', () => {
  const points = [[20, 30], [64, 56], [128, 150], [192, 200], [240, 245]]
  const curve = pointCurve(points)
  for (const [x, y] of points) close(curve(x / 255), y / 255)
  close(curve(0), 30 / 255)
  close(curve(1), 245 / 255)
  // Natural: no bend at the ends, so the first segment's midpoint sits on the cubic's chord-free form.
  const identity = pointCurve([[0, 0], [255, 255]])
  for (const v of [0, 0.1, 0.5, 1]) assert.equal(identity(v), v)
})

test('the parametric curve is the identity at zero and moves each region its own way', () => {
  const neutral = { shadows: 0, darks: 0, lights: 0, highlights: 0, shadowSplit: 25, midtoneSplit: 50, highlightSplit: 75 }
  for (const v of [0, 0.3, 1]) assert.equal(parametricCurve(neutral)(v), v)
  const lifted = parametricCurve({ ...neutral, shadows: 100 })
  assert.ok(lifted(0.125) > 0.125)
  close(lifted(0), 0)
  close(lifted(0.75), 0.75) // past the next split but one, untouched
  const lowered = parametricCurve({ ...neutral, highlights: -100 })
  assert.ok(lowered(0.875) < 0.875)
  close(lowered(1), 1)
})

test('curve tables are the composite then each channel, within 0–1', () => {
  const request = parseEngineRequest({ curve: { point: { rgb: [[0, 0], [128, 160], [255, 255]], blue: [[0, 0], [255, 128]] } } })
  const [red, green, blue] = curveTables(request.curve)
  assert.equal(red.length, CURVE_SAMPLES)
  assert.deepEqual(red, green)
  const composite = pointCurve([[0, 0], [128, 160], [255, 255]])
  red.forEach((v, i) => close(v, composite(i / (CURVE_SAMPLES - 1))))
  blue.forEach((v, i) => close(v, composite(i / (CURVE_SAMPLES - 1)) * (128 / 255)))
})

/** The table read as the kernel reads it: linear between its samples. */
const readTable = (table, v) => {
  const position = v * (CURVE_SAMPLES - 1), i = Math.min(Math.floor(position), CURVE_SAMPLES - 2)
  return table[i] + (position - i) * (table[i + 1] - table[i])
}

test('a point curve renders through its points, falling ones too: an inversion, an S that dips', () => {
  for (const points of [[[0, 255], [255, 0]], [[0, 0], [64, 120], [128, 60], [255, 255]], [[0, 30], [100, 200], [180, 40], [255, 220]]]) {
    const [table] = curveTables(parseEngineRequest({ curve: { point: { rgb: points } } }).curve)
    // Within a tenth of an 8-bit level of every point: the table's 257 samples, read linearly.
    for (const [x, y] of points) close(readTable(table, x / 255), y / 255, 0.1 / 255)
  }
  const [inverted] = curveTables(parseEngineRequest({ curve: { point: { rgb: [[0, 255], [255, 0]] } } }).curve)
  inverted.forEach((v, i) => close(v, 1 - i / (CURVE_SAMPLES - 1)))
})

test('calibration keeps white and is the identity at zero', () => {
  const zero = { shadowTint: 0, redHue: 0, redSaturation: 0, greenHue: 0, greenSaturation: 0, blueHue: 0, blueSaturation: 0 }
  calibrationMatrix(zero).forEach((v, i) => close(v, [1, 0, 0, 0, 1, 0, 0, 0, 1][i]))
  const m = calibrationMatrix({ ...zero, redHue: 60, greenSaturation: -40, blueHue: -30 })
  for (let r = 0; r < 3; r++) close(m[3 * r] + m[3 * r + 1] + m[3 * r + 2], 1, 1e-12)
  // Red turned toward green: the red primary gains green.
  const red = calibrationMatrix({ ...zero, redHue: 100 })
  assert.ok(red[3] > 0.1 && red[6] < 0)
})

test('a toning colour has luminance 1 and the hue asked for', () => {
  const P3 = [0.2289746, 0.6917385, 0.0792869]
  for (const hue of [0, 45, 220]) close(toningColour(hue).reduce((s, v, i) => s + v * P3[i], 0), 1, 1e-12)
  const [r, g, b] = toningColour(0)
  assert.ok(r > 1 && g === 0 && b === 0)
})

test('each stage’s switch and values land in its slots; black and white leaves HSL out', () => {
  const hsl = slotsOf({ hsl: { hue: { blue: 50 }, saturation: { green: -40 }, luminance: { red: 20 } } })
  assert.equal(at(hsl, SLOTS.hslOn), 1)
  close(at(hsl, SLOTS.hsl + 3 * BANDS.indexOf('blue')), 15)
  close(at(hsl, SLOTS.hsl + 3 * BANDS.indexOf('green') + 1), -0.4)
  close(at(hsl, SLOTS.hsl + 2), 0.2)
  const grey = slotsOf({ hsl: { hue: { blue: 50 } }, blackAndWhite: { enabled: true, blue: -40 } })
  assert.equal(at(grey, SLOTS.hslOn), 0)
  assert.equal(at(grey, SLOTS.mixOn), 1)
  close(at(grey, SLOTS.mix + BANDS.indexOf('blue')), -0.4)
  const vignette = slotsOf({ vignette: { amount: -50, style: 'paint-overlay' } })
  assert.deepEqual(vignette.slice(SLOTS.vignetteOn - 14, SLOTS.vignetteOn - 14 + 7), [1, -0.5, 0.5, 0, 0.5, 0, 3])
  const toning = slotsOf({ splitToning: { shadowHue: 200, shadowSaturation: 0, highlightSaturation: 40, balance: 30 } })
  assert.equal(at(toning, SLOTS.toningOn), 1)
  assert.deepEqual(toning.slice(SLOTS.toning - 14, SLOTS.toning - 14 + 3), [1, 1, 1]) // no shadow tint
  close(at(toning, SLOTS.toning + 6), 0.3)
})
