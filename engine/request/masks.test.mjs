// A request's masks as the scene pass takes them (masks.mjs). Run: node --test engine/request/
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fotufilmRequest, parseEngineRequest } from './engine-request.mjs'
import { cropFrame, frameToTurned } from './geometry.mjs'
import { LOCAL_FIELDS, localValues, maskBlob } from './masks.mjs'

const defaults = parseEngineRequest({})
const at = (values, field) => values[LOCAL_FIELDS.indexOf(field)]
const adjustments = (set) => parseEngineRequest({ masks: [{ adjustments: set, comps: [] }] }).masks[0].adjustments
const radial = { kind: 'radial', c: { x: 0.5, y: 0.5 }, rx: 0.2, ry: 0.3 }

test('local values: Lightroom numbers over 100, exposure in stops, hue in degrees', () => {
  const values = localValues(adjustments({ exposure: 1.5, contrast: 40, highlights: -60, noise: 30, hue: -20 }))
  assert.deepEqual([at(values, 'exposure'), at(values, 'contrast'), at(values, 'highlights'), at(values, 'noise'), at(values, 'hue')],
    [1.5, 0.4, -0.6, 0.3, -20])
  assert.ok(localValues(adjustments({})).every((v) => v === 0))
  // Moiré and defringe render nothing.
  assert.ok(localValues(adjustments({ moire: 50, defringe: -40 })).every((v) => v === 0))
})

test('local temperature warms and tint turns magenta, as gains in stops with green kept', () => {
  const warm = localValues(adjustments({ temp: 50 })), cool = localValues(adjustments({ temp: -50 }))
  assert.ok(at(warm, 'whiteBalanceRed') > 0 && at(warm, 'whiteBalanceBlue') < 0)
  assert.ok(at(cool, 'whiteBalanceRed') < 0 && at(cool, 'whiteBalanceBlue') > 0)
  assert.equal(at(warm, 'whiteBalanceGreen'), 0)
  const magenta = localValues(adjustments({ tint: 60 }))
  assert.ok(at(magenta, 'whiteBalanceRed') > 0 && at(magenta, 'whiteBalanceBlue') > 0)
})

test('the colour swatch: the hue at luminance 1, half way at full saturation; nothing at saturation 0', () => {
  const red = localValues(adjustments({ colourHue: 0, colourSat: 100 }))
  assert.equal(at(red, 'swatchGreen'), -0.5)
  assert.equal(at(red, 'swatchBlue'), -0.5)
  assert.ok(Math.abs(at(red, 'swatchRed') - (1 / 0.2627 - 1) / 2) < 1e-12)
  assert.ok(localValues(adjustments({ colourHue: 120, colourSat: 0 })).every((v) => v === 0))
})

test('the blob leaves out masks that select or apply nothing, and is null with none left', () => {
  const blob = (masks, crop) => maskBlob(parseEngineRequest({ masks, crop }), defaults)
  assert.equal(blob([]), null)
  assert.equal(blob([{ adjustments: { exposure: 1 }, comps: [] }, { adjustments: { moire: 30 }, comps: [radial] }]), null)
  const one = blob([{ adjustments: { exposure: 1 }, comps: [] }, { adjustments: { exposure: 1 }, comps: [{ ...radial, op: 'subtract' }] }])
  assert.equal(one[1], 1)
  // Header 13, the mask's 19 values and component count, then the radial's kind, op (as sent), invert.
  assert.deepEqual(one.slice(13 + 20, 13 + 23), [2, 1, 0])
  assert.equal(one.length, 13 + 20 + 3 + 7)
})

test('the frame map: identity, the turns alone with the crop off, and the crop as geometry.mjs cuts it', () => {
  const header = (crop, photograph) => maskBlob(parseEngineRequest({ crop, masks: [{ adjustments: { exposure: 1 }, comps: [radial] }] }), defaults, { photograph }).slice(0, 13)
  assert.deepEqual(header({}).slice(2, 11), [0, 1, 0, 0, 0, 1, 0, 0, 0])
  // Crop off, one clockwise turn and the mirror: (s, t) -> (1 − t, s) -> (t, s); the frame is the
  // photograph turned back, so its sides swap.
  const off = header({ enabled: false, quarterTurns: 1, mirror: true })
  assert.deepEqual(off.slice(2, 11), [0, 0, 1, 0, 1, 0, 0, 0, 1])
  const crop = { quarterTurns: 1, angle: 8, left: 0.1, top: 0.2, right: 0.85, bottom: 0.9 }
  const photograph = { width: 300, height: 200 }
  const h = header(crop, photograph)
  const frame = cropFrame(parseEngineRequest({ crop }).crop, 200, 300)
  for (const [s, t] of [[0, 0], [1, 0.3], [0.4, 1], [0.7, 0.2]]) {
    const [x, y] = frameToTurned(frame, s, t)
    assert.ok(Math.abs(h[2] + h[3] * s + h[4] * t - x / 200) < 1e-12)
    assert.ok(Math.abs(h[5] + h[6] * s + h[7] * t - y / 300) < 1e-12)
  }
  assert.deepEqual([h[8], h[9]], [200 / frame.width, 300 / frame.width])
  assert.equal(h[11], 1)
  assert.equal(header({}, null)[11], 1)
})

test('the global exposure is in the blob only when a mask keys its tone by it, so an exposure change leaves the rest alone', () => {
  const blob = (exposure, adjustments) =>
    maskBlob(parseEngineRequest({ light: { exposure }, masks: [{ adjustments, comps: [radial] }] }), defaults)
  for (const adjustments of [{ exposure: 0.5 }, { clarity: 40, saturation: 20, temp: 10 }]) {
    assert.deepEqual(blob(0.3, adjustments), blob(0, adjustments))
    assert.equal(blob(0.3, adjustments)[11], 1)
  }
  for (const field of ['highlights', 'shadows', 'contrast', 'whites', 'blacks']) {
    assert.equal(blob(1, { exposure: 0.5, [field]: 30 })[11], 2, field)
    assert.notDeepEqual(blob(0.3, { [field]: -30 }), blob(0, { [field]: -30 }), field)
  }
  // One mask's tone keys every mask's: the gain is the blob's, not a mask's.
  const two = maskBlob(parseEngineRequest({ light: { exposure: 1 }, masks: [
    { adjustments: { exposure: 0.5 }, comps: [radial] }, { adjustments: { shadows: 30 }, comps: [radial] }] }), defaults)
  assert.equal(two[11], 2)
})

test('masks reach the host beside the scene pass values, which a mask alone switches on; JSON keeps them', () => {
  const { immich } = fotufilmRequest({ light: { exposure: -1 }, masks: [{ adjustments: { clarity: 20, highlights: -30 }, comps: [radial] }] }, 'linux').edit
  assert.ok(Array.isArray(immich.masks))
  assert.equal(immich.masks[11], 0.5)
  assert.equal(immich.detail.length, 16)
  assert.deepEqual(JSON.parse(JSON.stringify(immich.masks)), immich.masks)
  assert.equal(fotufilmRequest({}, 'linux').edit.immich.masks, null)
  assert.equal(fotufilmRequest({}, 'linux').edit.immich.detail, null)
})
