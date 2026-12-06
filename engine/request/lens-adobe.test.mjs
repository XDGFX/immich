// An Adobe lens profile's numbers as a RadialModel, against closed forms, and the blob that
// carries them. Run: node --test engine/request/
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  FULL_FRAME_DIAGONAL,
  LENS_LIMITS,
  LensProfileError,
  adobeModel,
  calibrationWeights,
  lensProfileBlob,
  lensProfileNumbers,
  readLensProfileBlob,
} from './lens-adobe.mjs'

const W = 6000, H = 4000
const model = (fields = {}) => ({ focalLengthX: 0.8, focalLengthY: null, centre: [0.5, 0.5], radial: [0, 0, 0], ...fields })
const vignette = (params, fields = {}) => ({ focalLengthX: 0.8, focalLengthY: null, centre: [0.5, 0.5], params, ...fields })
const calibration = (fields = {}) => ({ focalLength: 18, aperture: 4, distance: null, sensorFormatFactor: 1.5, perspective: model(), ...fields })
const profile = (...entries) => lensProfileNumbers({ entries })
const close = (actual, expected, what, tolerance = 1e-9) => assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)), `${what}: ${actual} is not ${expected}`)
const F = 0.8 * Math.max(W, H) // a model's focal length in pixels

test('a profile with zero coefficients is the identity', () => {
  const m = adobeModel(profile(calibration({ vignette: vignette([0, 0, 0]) })), { width: W, height: H, focalLength: 18 })
  for (const r of [1, 500, 3605])
    for (const c of [0, 1, 2]) close(m.source(c, r), r, `channel ${c} at ${r}`)
  close(m.attenuation(3000), 1, 'attenuation')
  assert.deepEqual(m.centre, [W / 2, H / 2])
})

test('a pure k1 gives source = r(1 + k1 (r/f)²), f the focal length over the longer side, about the given centre', () => {
  const k1 = -0.07
  const m = adobeModel(profile(calibration({ perspective: model({ radial: [k1, 0, 0], centre: [0.52, 0.47] }) })), { width: W, height: H, focalLength: 18 })
  for (const r of [100, 2000, 3600]) close(m.source(1, r), r * (1 + k1 * (r / F) ** 2), `r ${r}`)
  close(m.centre[0], 0.52 * W, 'centre x')
  close(m.centre[1], 0.47 * H, 'centre y')
  assert.equal(m.distortion, true)
  assert.equal(m.chromaticAberration, false)
  assert.equal(m.vignetting, false)
})

test('k2 and k3 are the fourth and sixth powers', () => {
  const [k1, k2, k3] = [0.01, -0.02, 0.03]
  const m = adobeModel(profile(calibration({ perspective: model({ radial: [k1, k2, k3] }) })), { width: W, height: H })
  const r = 3000, n = r / F
  close(m.source(1, r), r * (1 + k1 * n ** 2 + k2 * n ** 4 + k3 * n ** 6), 'source')
})

test('without FocalLengthX the focal length is FocalLength over the longer side of a sensor SensorFormatFactor smaller than full frame', () => {
  const k1 = 0.05
  const m = adobeModel(profile(calibration({ focalLength: 30, sensorFormatFactor: 1.5, perspective: model({ focalLengthX: null, radial: [k1, 0, 0] }) })), {
    width: W,
    height: H,
    focalLength: 30,
  })
  const longerMm = (FULL_FRAME_DIAGONAL / 1.5) * (W / Math.hypot(W, H)) // 24 mm for 3:2
  const f = (30 / longerMm) * W, r = 2500
  close(longerMm, 24, 'a 1.5× 3:2 sensor’s longer side')
  close(m.source(1, r), r * (1 + k1 * (r / f) ** 2), 'source')
})

test('between two focal lengths, a profile is interpolated linearly in millimetres; outside them the nearest is used', () => {
  const [ka, kb] = [-0.1, 0.04]
  const numbers = profile(
    calibration({ focalLength: 18, perspective: model({ radial: [ka, 0, 0] }) }),
    calibration({ focalLength: 55, perspective: model({ radial: [kb, 0, 0] }) }),
  )
  const r = 3000, at = (focalLength) => adobeModel(numbers, { width: W, height: H, focalLength }).source(1, r)
  const k30 = ka + ((30 - 18) / (55 - 18)) * (kb - ka)
  close(at(30), r * (1 + k30 * (r / F) ** 2), '30 mm')
  close(at(10), r * (1 + ka * (r / F) ** 2), 'below the range')
  close(at(70), r * (1 + kb * (r / F) ** 2), 'above the range')
})

test('vignetting is 1 + α1 r² + α2 r⁴ + α3 r⁶, interpolated linearly in stops of aperture', () => {
  const [a4, a16] = [-0.4, -0.1]
  const numbers = profile(
    calibration({ aperture: 4, vignette: vignette([a4, 0.02, -0.001]) }),
    calibration({ aperture: 16, vignette: vignette([a16, 0.02, -0.001]) }),
  )
  const r = 2000, n = r / F
  const at = (aperture) => adobeModel(numbers, { width: W, height: H, focalLength: 18, aperture }).attenuation(r)
  const expected = (a1) => 1 + a1 * n ** 2 + 0.02 * n ** 4 - 0.001 * n ** 6
  close(at(4), expected(a4), 'f/4')
  close(at(8), expected((a4 + a16) / 2), 'f/8, halfway in stops')
  close(at(null), expected(a4), 'no aperture: the widest')
  assert.equal(adobeModel(numbers, { width: W, height: H }).vignetting, true)
})

test('focus distance is interpolated linearly in dioptres, a calibration without one at infinity; none recorded is the farthest', () => {
  const [near, far] = [0.02, -0.03]
  const numbers = profile(
    calibration({ distance: 1, perspective: model({ radial: [near, 0, 0] }) }),
    calibration({ distance: null, perspective: model({ radial: [far, 0, 0] }) }),
  )
  const r = 3000, at = (distance) => adobeModel(numbers, { width: W, height: H, focalLength: 18, distance }).source(1, r)
  close(at(2), r * (1 + ((near + far) / 2) * (r / F) ** 2), '2 m, halfway from 1 m to infinity in dioptres')
  close(at(null), r * (1 + far * (r / F) ** 2), 'no distance: the farthest')
  close(at(0.5), r * (1 + near * (r / F) ** 2), 'nearer than any calibration')
})

test('the levels nest: focal length, then aperture within each, then distance within each', () => {
  const entries = [
    calibration({ focalLength: 18, aperture: 4 }),
    calibration({ focalLength: 18, aperture: 8 }),
    calibration({ focalLength: 55, aperture: 4 }),
    calibration({ focalLength: 55, aperture: 16, distance: 1 }),
    calibration({ focalLength: 55, aperture: 16, distance: 3 }),
  ]
  const weights = calibrationWeights(entries, { focalLength: 36.5, aperture: 8, distance: 2 })
  const of = (entry) => weights.find((w) => w.entry === entry)?.weight ?? 0
  const t = (1 / 2 - 1) / (1 / 3 - 1) // 2 m between 1 m and 3 m in dioptres
  close(of(entries[1]), 0.5, 'f/8 at 18 mm')
  close(of(entries[0]), 0, 'f/4 at 18 mm')
  close(of(entries[2]), 0.5 * 0.5, 'f/4 at 55 mm, f/8 halfway to f/16 in stops')
  close(of(entries[3]), 0.5 * 0.5 * (1 - t), '1 m')
  close(of(entries[4]), 0.5 * 0.5 * t, '3 m')
})

test('red and blue are ScaleFactor·(1 + k1 rg²) times green’s distorted radius rg', () => {
  const [kg, kr, s] = [-0.05, 0.002, 1.0015]
  const m = adobeModel(
    profile(
      calibration({
        perspective: model({ radial: [kg, 0, 0] }),
        chromaticRedGreen: { ...model({ radial: [kr, 0, 0] }), scale: s },
        chromaticBlueGreen: { ...model(), scale: 1 / s },
      }),
    ),
    { width: W, height: H },
  )
  const r = 3000, green = r * (1 + kg * (r / F) ** 2)
  close(m.source(1, r), green, 'green')
  close(m.source(0, r), green * s * (1 + kr * (green / F) ** 2), 'red')
  close(m.source(2, r), green / s, 'blue')
  assert.equal(m.chromaticAberration, true)
})

test('a blob carries a profile’s numbers and nothing else, and reads back to them', () => {
  const parsed = { profileName: 'Secret Lens Name', model: 'Secret Lens Name', entries: [calibration({ vignette: vignette([-0.3, 0, 0]) })] }
  const blob = lensProfileBlob(parsed)
  assert.ok(!new TextDecoder().decode(blob).includes('Secret'))
  assert.deepEqual(readLensProfileBlob(blob), lensProfileNumbers(parsed))
})

test('a blob is refused when cut short, not finite, of absurd size, or of another version', () => {
  const good = new TextDecoder().decode(lensProfileBlob({ entries: [calibration()] }))
  const refused = (blob, what) => assert.throws(() => readLensProfileBlob(blob), LensProfileError, what)
  refused(good.slice(0, good.length - 5), 'cut short')
  refused(new Uint8Array(0), 'empty')
  refused(good.replace('"radial":[0,0,0]', '"radial":[NaN,0,0]'), 'NaN')
  refused(good.replace('"radial":[0,0,0]', '"radial":[1e999,0,0]'), 'infinite')
  refused(good.replace('"radial":[0,0,0]', '"radial":[0,0]'), 'two coefficients')
  refused(good.replace('"version":1', '"version":2'), 'another version')
  const many = JSON.parse(good)
  many.entries = Array.from({ length: LENS_LIMITS.entries + 1 }, () => many.entries[0])
  refused(JSON.stringify(many), 'too many calibrations')
  refused(JSON.stringify({ ...many, entries: [] }), 'no calibrations')
})
