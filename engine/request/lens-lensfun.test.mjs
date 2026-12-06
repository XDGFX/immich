// A Lensfun lens as a RadialModel (lens-lensfun.mjs), against the closed forms Lensfun documents,
// and the matching of lenses to a photograph. Synthetic lenses in the converter's JSON form.
// Run: node --test engine/request/
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { interpolateFocal, lensfunMakers, lensfunModel, lensWords, matchLensfun } from './lens-lensfun.mjs'

const near = (actual, expected, tolerance = 1e-9) => assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)), `${actual} ≠ ${expected}`)

// A 3:2 frame whose shorter side is 2000 px: the distortion unit is 1000 px at the calibration's crop.
const FRAME = { width: 3000, height: 2000 }
const set = (cropFactor, entries, aspectRatio = 1.5) => ({ cropFactor, aspectRatio, distortion: [], tca: [], vignetting: [], ...entries })
const lens = (calibrations, extra = {}) => ({ maker: 'Test', model: 'Test 50mm f/2', mounts: ['Test Mount'], cropFactor: calibrations[0].cropFactor, type: 'rectilinear', focal: [50, 50], calibrations, ...extra })
const camera = (cropFactor) => ({ maker: 'Test', model: 'Camera', mount: 'Test Mount', cropFactor })

test('ptlens: the corrected image enlarged by 1/d, r = 1 at half the shorter side', () => {
  const [a, b, c] = [0.01, -0.03, 0.005], d = 1 - a - b - c
  const model = lensfunModel(lens([set(1.5, { distortion: [{ model: 'ptlens', focal: 50, terms: [a, b, c] }] })]), camera(1.5), { ...FRAME, focalLength: 50 })
  for (const r of [10, 700, 1000, 1803]) {
    const rho = r / 1000 / d // Hugin's corrected radius
    near(model.source(1, r), 1000 * rho * (a * rho ** 3 + b * rho ** 2 + c * rho + d))
  }
  near(model.source(1, 1e-3) / 1e-3, 1, 1e-6) // the centre keeps its scale
  assert.deepEqual([model.distortion, model.chromaticAberration, model.vignetting], [true, false, false])
  assert.deepEqual(model.centre, [1500, 1000])
  assert.equal(model.attenuation(900), 1)
})

test('poly3 is ptlens with b = k1; poly5 has no d', () => {
  const k1 = -0.04
  const poly3 = lensfunModel(lens([set(1.5, { distortion: [{ model: 'poly3', focal: 50, terms: [k1] }] })]), camera(1.5), { ...FRAME, focalLength: 50 })
  const rho = 800 / 1000 / (1 - k1)
  near(poly3.source(1, 800), 1000 * rho * (1 - k1 + k1 * rho ** 2))
  const [p1, p2] = [0.02, -0.005]
  const poly5 = lensfunModel(lens([set(1.5, { distortion: [{ model: 'poly5', focal: 50, terms: [p1, p2] }] })]), camera(1.5), { ...FRAME, focalLength: 50 })
  near(poly5.source(1, 1500), 1500 * (1 + p1 * 1.5 ** 2 + p2 * 1.5 ** 4))
})

test('TCA moves red and blue from where distortion put them; green is distortion alone', () => {
  const linear = lensfunModel(lens([set(1.5, { tca: [{ model: 'linear', focal: 50, terms: [1.0004, 0.9993] }] })]), camera(1.5), { ...FRAME, focalLength: 50 })
  near(linear.source(0, 1200), 1.0004 * 1200)
  near(linear.source(2, 1200), 0.9993 * 1200)
  near(linear.source(1, 1200), 1200)
  assert.deepEqual([linear.distortion, linear.chromaticAberration], [false, true])

  const [vr, vb, cr, cb, br, bb] = [1.0002, 0.9997, 0.0003, -0.0002, 0.0001, 0.0002]
  const k1 = 0.02
  const both = lensfunModel(
    lens([set(1.5, { distortion: [{ model: 'poly5', focal: 50, terms: [k1, 0] }], tca: [{ model: 'poly3', focal: 50, terms: [vr, vb, cr, cb, br, bb] }] })]),
    camera(1.5),
    { ...FRAME, focalLength: 50 },
  )
  const rd = 1200 * (1 + k1 * 1.2 ** 2), u = rd / 1000
  near(both.source(1, 1200), rd)
  near(both.source(0, 1200), rd * (br * u * u + cr * u + vr))
  near(both.source(2, 1200), rd * (bb * u * u + cb * u + vb))
})

test('pa vignetting: r = 1 at the corner, in the original', () => {
  const [k1, k2, k3] = [-0.3, 0.1, -0.02]
  const vignetted = lens([set(1.5, { vignetting: [{ model: 'pa', focal: 50, aperture: 2, distance: 1000, terms: [k1, k2, k3] }] })])
  const model = lensfunModel(vignetted, camera(1.5), { ...FRAME, focalLength: 50, aperture: 2 })
  const corner = Math.hypot(1500, 1000)
  near(model.attenuation(corner), 1 + k1 + k2 + k3)
  const u = 600 / corner
  near(model.attenuation(600), 1 + k1 * u ** 2 + k2 * u ** 4 + k3 * u ** 6)
  assert.deepEqual([model.distortion, model.vignetting], [false, true])
  near(model.source(0, 600), 600)
  // No aperture recorded: no vignetting correction, and nothing else here, so no model.
  assert.equal(lensfunModel(vignetted, camera(1.5), { ...FRAME, focalLength: 50 }), null)
})

test('a calibration is scaled from its crop factor to the camera’s; without a camera, its own', () => {
  const k1 = 0.03
  const full = lens([set(1, { distortion: [{ model: 'poly5', focal: 50, terms: [k1, 0] }], vignetting: [{ model: 'pa', focal: 50, aperture: 2, distance: 1000, terms: [-0.5, 0, 0] }] })])
  const onCrop = lensfunModel(full, camera(1.5), { ...FRAME, focalLength: 50, aperture: 2 })
  // The APS-C frame is the middle of the full frame: 1.5 × its half shorter side is the unit.
  assert.equal(onCrop.lensfun.distortion.unit, 1500)
  near(onCrop.source(1, 1500), 1500 * (1 + k1))
  near(onCrop.attenuation(1.5 * Math.hypot(1500, 1000)), 0.5)
  const own = lensfunModel(full, null, { ...FRAME, focalLength: 50, aperture: 2 })
  assert.equal(own.lensfun.distortion.unit, 1000)
  // The unit also follows the calibration's aspect ratio: half its shorter side.
  const fourThirds = lens([set(2, { distortion: [{ model: 'poly5', focal: 50, terms: [k1, 0] }] }, 4 / 3)])
  near(lensfunModel(fourThirds, camera(2), { width: 4000, height: 3000, focalLength: 50 }).lensfun.distortion.unit, 1500)
})

test('the calibration set: the largest crop factor the camera’s is within 4% of', () => {
  const entry = (k1) => ({ distortion: [{ model: 'poly5', focal: 50, terms: [k1, 0] }] })
  const two = lens([set(1, entry(0.01)), set(1.5, entry(0.02))])
  assert.deepEqual(lensfunModel(two, camera(1.55), { ...FRAME, focalLength: 50 }).lensfun.distortion.terms, [0.02, 0])
  assert.deepEqual(lensfunModel(two, camera(1.45), { ...FRAME, focalLength: 50 }).lensfun.distortion.terms, [0.02, 0])
  assert.deepEqual(lensfunModel(two, camera(1.3), { ...FRAME, focalLength: 50 }).lensfun.distortion.terms, [0.01, 0])
  // A frame larger than any calibration covers: nothing.
  assert.equal(lensfunModel(two, camera(0.9), { ...FRAME, focalLength: 50 }), null)
})

test('focal interpolation: terms × focal length, splined, ÷ the target’s; TCA’s v terms unscaled', () => {
  const zoom = (entries) => lens([set(1.5, entries)], { focal: [20, 40] })
  const distortion = lensfunModel(
    zoom({ distortion: [{ model: 'ptlens', focal: 20, terms: [0.01, -0.04, 0.02] }, { model: 'ptlens', focal: 40, terms: [0.002, 0.01, -0.006] }] }),
    camera(1.5),
    { ...FRAME, focalLength: 30 },
  ).lensfun.distortion
  // Two calibrations: the spline's tangents are the chord, so it is a straight line in term × focal.
  ;[0.01, -0.04, 0.02].forEach((t20, i) => near(distortion.terms[i], (t20 * 20 + [0.002, 0.01, -0.006][i] * 40) / 2 / 30))

  const tca = lensfunModel(
    zoom({ tca: [{ model: 'poly3', focal: 20, terms: [1.001, 0.999, 0, 0, 0.0002, 0] }, { model: 'poly3', focal: 40, terms: [1.003, 0.997, 0, 0, 0.0004, 0] }] }),
    camera(1.5),
    { ...FRAME, focalLength: 30 },
  ).lensfun.tca
  near(tca.terms[0], 1.002)
  near(tca.terms[1], 0.998)
  near(tca.terms[4], (0.0002 * 20 + 0.0004 * 40) / 2 / 30)
})

test('focal interpolation: exact, outside the range, and four points on a line', () => {
  const scale = (f) => f
  const entries = [10, 20, 30, 40].map((focal) => ({ focal, terms: [(0.5 + 0.01 * focal) / focal] }))
  // term × focal = 0.5 + 0.01·focal at equally spaced focal lengths: the Hermite spline is exact.
  near(interpolateFocal(entries, 25, scale).terms[0], (0.5 + 0.25) / 25)
  assert.deepEqual(interpolateFocal(entries, 20, scale).terms, entries[1].terms)
  assert.deepEqual(interpolateFocal(entries, 5, scale).terms, entries[0].terms)
  assert.deepEqual(interpolateFocal(entries, 60, scale).terms, entries[3].terms)
})

test('vignetting: a calibration hit is taken as it is; between two, weighted by distance; far, none', () => {
  const pa = (focal, aperture, distance, k1) => ({ model: 'pa', focal, aperture, distance, terms: [k1, 0, 0] })
  const zoom = lens([set(1.5, { vignetting: [pa(20, 4, 1000, -0.4), pa(40, 4, 1000, -0.2), pa(20, 4, 1, -0.6)] })], { focal: [20, 40] })
  const at = (o) => lensfunModel(zoom, camera(1.5), { ...FRAME, ...o })
  assert.deepEqual(at({ focalLength: 20, aperture: 4, distance: 1000 }).lensfun.vignetting.terms, [-0.4, 0, 0])
  // No distance recorded: the farthest calibration's.
  assert.deepEqual(at({ focalLength: 20, aperture: 4, distance: null }).lensfun.vignetting.terms, [-0.4, 0, 0])
  // Halfway along the focal range at 1000 m: equal weights for the two at 1000 m, little for the one at 1 m.
  const k1 = at({ focalLength: 30, aperture: 4, distance: 1000 }).lensfun.vignetting.terms[0]
  const w = [0.5, 0.5, Math.hypot(0.5, 0.1 - 0.0001)].map((d) => d ** -3.5)
  near(k1, (w[0] * -0.4 + w[1] * -0.2 + w[2] * -0.6) / (w[0] + w[1] + w[2]))
  // f/1 is 4/1 − 4/4 = 3 away from every calibration: past 1, so no vignetting data, and no model.
  assert.equal(at({ focalLength: 30, aperture: 1, distance: 1000 }), null)
})

test('a set that mixes models uses the first one’s; a zoom with no focal length has no model', () => {
  const mixed = lens([set(1.5, { distortion: [{ model: 'poly3', focal: 50, terms: [0.02] }, { model: 'ptlens', focal: 50, terms: [0.1, 0.1, 0.1] }] })])
  assert.equal(lensfunModel(mixed, camera(1.5), { ...FRAME, focalLength: 50 }).lensfun.distortion.model, 'poly3')
  const zoom = lens([set(1.5, { distortion: [{ model: 'poly3', focal: 20, terms: [0.02] }, { model: 'poly3', focal: 40, terms: [0.01] }] })], { focal: [20, 40] })
  assert.equal(lensfunModel(zoom, camera(1.5), { ...FRAME, focalLength: null }), null)
  assert.equal(lensfunModel(mixed, camera(1.5), { ...FRAME, focalLength: null }).lensfun.focal, 50)
})

test('a decentred lens: its centre offset in half the shorter side', () => {
  const model = lensfunModel(lens([set(1.5, { distortion: [{ model: 'poly3', focal: 50, terms: [0.02] }] })], { centre: [0.1, -0.05] }), camera(1.5), { ...FRAME, focalLength: 50 })
  assert.deepEqual(model.centre, [1500 + 100, 1000 - 50])
})

// --- Matching ---

const calibrated = (cropFactor) => [set(cropFactor, { distortion: [{ model: 'poly3', focal: 18, terms: [0.01] }] })]
const LENSES = [
  { maker: 'Nikon', model: 'Nikon AF-S DX Nikkor 18-55mm f/3.5-5.6G VR', mounts: ['Nikon F AF'], calibrations: calibrated(1.5) },
  { maker: 'Nikon', model: 'Nikon AF-S DX Nikkor 18-55mm f/3.5-5.6G VR II Extra', mounts: ['Nikon F AF'], calibrations: calibrated(1.5) },
  { maker: 'Nikon', model: 'Nikon AI-S DX Nikkor 18-55mm f/3.5-5.6G VR', mounts: ['Nikon F AI'], calibrations: calibrated(1.5) },
  { maker: 'Nikon', model: 'Nikon 1 Nikkor 18-55mm f/3.5-5.6', mounts: ['Nikon CX'], calibrations: calibrated(2.7) },
  { maker: 'Nikon', model: 'Nikon Nikkor 18-50mm f/3.5-5.6', mounts: ['Nikon F AF'], calibrations: calibrated(1.5) },
  { maker: 'Nikon', model: 'Nikon AF-S Nikkor 18-55mm f/3.5-5.6 Wide', mounts: ['Nikon F AF'], calibrations: calibrated(2) },
  { maker: 'Nikon', model: 'Coolpix A & compatibles (Standard)', mounts: ['nikonCoolpixA'], localised: { en: { maker: 'Nikon', model: 'fixed lens' } }, calibrations: calibrated(1.5) },
]
const CAMERAS = {
  cameras: [
    { maker: 'Nikon Corporation', model: 'Nikon D3200', mount: 'Nikon F AF', cropFactor: 1.534, localised: { en: { maker: 'Nikon', model: 'D3200' } } },
    { maker: 'Nikon Corporation', model: 'Nikon Coolpix A', mount: 'nikonCoolpixA', cropFactor: 1.534 },
  ],
  mounts: [
    { name: 'Nikon F AF', compat: ['Nikon F', 'Nikon F AI', 'Nikon F AI-S'] },
    { name: 'Nikon CX', compat: [] },
  ],
}
const models = (found) => found.map((l) => l.model)

test('lens words as Lensfun splits them: ".0" dropped, a lone f and lone punctuation left out', () => {
  assert.deepEqual(lensWords('18.0-55.0 mm f/3.5-5.6'), ['18', '3.5', '5.6', '55', 'mm'].sort())
  assert.deepEqual(lensWords('M.Zuiko 12-40mm F2.8 +'), ['+', '12', '2.8', '40', 'm', 'mm', 'zuiko'].sort())
})

test('matching: the camera’s mount over a compatible one; the wrong mount or too small a calibration never', () => {
  const found = matchLensfun(LENSES, CAMERAS, { cameraMake: 'NIKON CORPORATION', cameraModel: 'NIKON  D3200', lensModel: '18.0-55.0 mm f/3.5-5.6' })
  // The first two have as many words; the third more, so less of its name is matched.
  assert.deepEqual(models(found), [
    'Nikon AF-S DX Nikkor 18-55mm f/3.5-5.6G VR',
    'Nikon AI-S DX Nikkor 18-55mm f/3.5-5.6G VR',
    'Nikon AF-S DX Nikkor 18-55mm f/3.5-5.6G VR II Extra',
  ])
})

test('matching: every recorded word must be in the name, the fuller match first, focal ranges agreeing', () => {
  const exif = { cameraMake: 'NIKON CORPORATION', cameraModel: 'NIKON D3200' }
  assert.deepEqual(models(matchLensfun(LENSES, CAMERAS, { ...exif, lensModel: 'AF-S DX Nikkor 18-55mm f/3.5-5.6G VR' })), [
    'Nikon AF-S DX Nikkor 18-55mm f/3.5-5.6G VR',
    'Nikon AF-S DX Nikkor 18-55mm f/3.5-5.6G VR II Extra',
  ])
  assert.deepEqual(models(matchLensfun(LENSES, CAMERAS, { ...exif, lensModel: 'Sigma 18-55mm' })), [])
  // "50mm" is in "18-50mm", but the stated ranges differ.
  assert.deepEqual(models(matchLensfun(LENSES, CAMERAS, { ...exif, lensModel: 'Nikkor 50mm' })), [])
})

test('matching without a lens model: a fixed-lens camera’s own lens, nothing for an interchangeable one', () => {
  assert.deepEqual(models(matchLensfun(LENSES, CAMERAS, { cameraMake: 'Nikon Corporation', cameraModel: 'Nikon Coolpix A', lensModel: null })), ['Coolpix A & compatibles (Standard)'])
  assert.deepEqual(matchLensfun(LENSES, CAMERAS, { cameraMake: 'Nikon Corporation', cameraModel: 'Nikon D3200', lensModel: '' }), [])
})

test('matching an unlisted camera: no mount or crop test, words only', () => {
  const found = matchLensfun(LENSES, CAMERAS, { cameraMake: 'Unknown', cameraModel: 'Z', lensModel: 'Nikkor 18-55mm f/3.5-5.6' })
  assert.equal(found.length, 5)
})

test('the makers to load: from the lens’s words and the camera’s spellings', () => {
  const index = { makers: [{ maker: 'Nikon' }, { maker: 'Sigma' }, { maker: 'Tamron' }, { maker: 'Carl Zeiss' }] }
  assert.deepEqual(lensfunMakers(index, CAMERAS, { cameraMake: 'NIKON CORPORATION', cameraModel: 'NIKON D3200', lensMake: null, lensModel: 'SIGMA 18-35mm F1.8 DC HSM' }), ['Nikon', 'Sigma'])
  assert.deepEqual(lensfunMakers(index, CAMERAS, { cameraMake: 'Acme', cameraModel: 'X', lensMake: 'Carl Zeiss', lensModel: 'Touit 2.8/12' }), ['Carl Zeiss'])
})
