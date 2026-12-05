#!/usr/bin/env node
// The camera profile pipeline checked against what the DNG specification (1.7.1, chapter 6) says
// it must give, on synthetic colours through synthetic profiles of our own: no Adobe file, and no
// expected value taken from the code under test. Writes one directory per case for
// engine/test/host/camera_profile_test.cpp, which runs the shipped ffc_camera_profile_apply on it
// (engine/scripts/test-camera-profile.sh runs both).
//
// Each profile is written as a DCP (synthetic-profiles.mjs), read back by camera-profiles.mjs and
// turned into the blob the hosts get, so the reader and the blob writer are under test too. The
// expected outputs are closed forms:
//   - a ForwardMatrix or ColorMatrix that equals the decode's own matrix gives the input back;
//   - a hue shift of exactly 120° permutes ProPhoto's channels, (r, g, b) to (b, r, g);
//   - a saturation scale of 0 gives grey at the colour's maximum;
//   - a value scale or BaselineExposureOffset scales ProPhoto linearly;
//   - between two calibrations, the tables mix by the white's inverse temperature (McCamy's), and
//     a uniform hue shift θ rotates HSV hue by θ (the HSV of DNG_RGBtoHSV, written out below).
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseDCP, parseLookXMP, profileBlob } from '../../render/camera-profiles.mjs'
import { syntheticDCP, syntheticLookXMP, uniformTable } from '../../render/synthetic-profiles.mjs'

const out = resolve(process.argv[2] ?? join(fileURLToPath(new URL('../..', import.meta.url)), 'build', 'camera-profile-cases'))

// 3×3 matrices by rows, in double.
const mul = (a, b) => Array.from({ length: 9 }, (_, i) => [0, 1, 2].reduce((s, k) => s + a[Math.floor(i / 3) * 3 + k] * b[k * 3 + (i % 3)], 0))
const apply = (m, v) => [0, 1, 2].map((r) => m[r * 3] * v[0] + m[r * 3 + 1] * v[1] + m[r * 3 + 2] * v[2])
function inv(m) {
  const [a, b, c, d, e, f, g, h, i] = m
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g)
  return [e * i - f * h, c * h - b * i, b * f - c * e, f * g - d * i, a * i - c * g, c * d - a * f, d * h - e * g, b * g - a * h, a * e - b * d].map((v) => v / det)
}
const XYZ = (x, y) => [x / y, 1, (1 - x - y) / y]
function rgbToXYZ([rx, ry, gx, gy, bx, by, wx, wy]) {
  const p = [XYZ(rx, ry), XYZ(gx, gy), XYZ(bx, by)]
  const m = [p[0][0], p[1][0], p[2][0], p[0][1], p[1][1], p[2][1], p[0][2], p[1][2], p[2][2]]
  const s = apply(inv(m), XYZ(wx, wy))
  return m.map((v, i) => v * s[i % 3])
}
function bradford([sx, sy], [dx, dy]) {
  const m = [0.8951, 0.2664, -0.1614, -0.7502, 1.7135, 0.0367, 0.0389, -0.0685, 1.0296]
  const s = apply(m, XYZ(sx, sy)), d = apply(m, XYZ(dx, dy))
  return mul(inv(m), mul([d[0] / s[0], 0, 0, 0, d[1] / s[1], 0, 0, 0, d[2] / s[2]], m))
}
const D50 = [0.3457, 0.3585], D65 = [0.3127, 0.329]
const rec2020 = rgbToXYZ([0.708, 0.292, 0.17, 0.797, 0.131, 0.046, ...D65])
const proPhoto = rgbToXYZ([0.7347, 0.2653, 0.1596, 0.8404, 0.0366, 0.0001, ...D50])
/** Scene (linear Rec. 2020, D65) to linear ProPhoto (D50), as the DNG pipeline works in. */
const toProPhoto = mul(inv(proPhoto), mul(bradford(D65, D50), rec2020))
const fromProPhoto = inv(toProPhoto)

// The decode's matrix, white-balanced camera RGB to the scene, rows adding to one (as
// ffc_image camera_matrix), and a ForwardMatrix that reads the camera exactly as it does.
const DECODE = [1.6, -0.5, -0.1, -0.2, 1.4, -0.2, 0.0, -0.4, 1.4]
const SAME_FORWARD = mul(bradford(D65, D50), mul(rec2020, DECODE))
const NEUTRAL = [0.52, 1, 0.71]
const CAMERA = [0.9, -0.3, -0.05, -0.4, 1.2, 0.2, -0.05, 0.12, 0.6] // some XYZ-to-camera matrix

// DNG_RGBtoHSV / DNG_HSVtoRGB (dng_utils.h), written out from the specification's definition.
function hsv([r, g, b]) {
  const v = Math.max(r, g, b), gap = v - Math.min(r, g, b)
  if (!(gap > 0)) return [0, 0, v]
  let h = r === v ? (g - b) / gap : g === v ? 2 + (b - r) / gap : 4 + (r - g) / gap
  if (h < 0) h += 6
  return [h, gap / v, v]
}
function rgb([h, s, v]) {
  if (!(s > 0)) return [v, v, v]
  h = ((h % 6) + 6) % 6
  const i = Math.floor(h), f = h - i, p = v * (1 - s), q = v * (1 - s * f), t = v * (1 - s * (1 - f))
  return [[v, t, p], [q, v, p], [p, v, t], [p, q, v], [t, p, v], [v, p, q]][i]
}

// Colours in ProPhoto: a seeded spread over the cube, greys, primaries, black.
let seed = 20261205
const random = () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 2 ** 32)
const inside = [
  [0, 0, 0], [0.18, 0.18, 0.18], [1, 1, 1], [1, 0, 0], [0, 1, 0], [0, 0, 1], [0.9, 0.5, 0.1],
  ...Array.from({ length: 400 }, () => [random(), random(), random()]),
]

const cases = []
/** A case: the DCP (and look) the hosts read, colours in ProPhoto and what each must become. */
function add(name, { dcp, look = null, neutral = NEUTRAL, colours = inside, expect, tolerance = 2e-5 }) {
  const blob = profileBlob(parseDCP(syntheticDCP(dcp)), look && parseLookXMP(syntheticLookXMP(look)))
  cases.push({ name, blob, neutral, colours, expect, tolerance })
}

const forward = { colorMatrix1: CAMERA, forwardMatrix1: SAME_FORWARD }
const permute = ([r, g, b]) => [b, r, g]

add('forward-matrix-equal-to-the-decode-is-identity', { dcp: forward, expect: (q) => q })
add('color-matrix-equal-to-the-decode-is-identity', {
  // XYZ to camera such that its inverse, unbalanced by the neutral, is the decode's matrix.
  dcp: { colorMatrix1: mul([NEUTRAL[0], 0, 0, 0, NEUTRAL[1], 0, 0, 0, NEUTRAL[2]], inv(mul(rec2020, DECODE))) },
  expect: (q) => q,
})
add('hue-sat-map-120-degrees-permutes-channels', {
  dcp: { ...forward, hueSatMap: uniformTable(6, 4, 1, [120, 1, 1]) },
  expect: permute,
})
add('hue-sat-map-saturation-0-is-grey-at-the-maximum', {
  dcp: { ...forward, hueSatMap: uniformTable(90, 30, 1, [0, 0, 1]) },
  expect: (q) => Array(3).fill(Math.max(...q)),
})
add('baseline-exposure-offset-scales-linearly', {
  dcp: { ...forward, baselineExposureOffset: 1 },
  expect: (q) => q.map((v) => 2 * v),
})
add('look-table-value-scale-scales-linearly', {
  dcp: { ...forward, lookTable: uniformTable(36, 8, 16, [0, 1, 0.5]) },
  expect: (q) => q.map((v) => 0.5 * v),
})
// A 3-D table read on its value axis: hue shift 0 at value 0, 120° at value 0.5, 0 at value 1, so
// colours whose maximum is exactly 0.5 sit on the middle division.
const valued = { hue: 6, sat: 2, val: 3, data: [0, 120, 0].flatMap((shift) => Array(12).fill([shift, 1, 1]).flat()) }
add('look-table-value-division-0-5-permutes', {
  dcp: { ...forward, lookTable: valued },
  colours: inside.map((q) => q.map((v) => (Math.max(...q) > 0 ? (0.5 * v) / Math.max(...q) : 0))),
  expect: permute,
})
add('adobe-color-look-after-the-dcp', {
  // The DCP's own LookTable halves value, the look then rotates: both apply, in that order.
  dcp: { ...forward, lookTable: uniformTable(4, 2, 1, [0, 1, 0.5]) },
  look: { table: uniformTable(36, 16, 16, [120, 1, 1]) },
  expect: (q) => permute(q.map((v) => 0.5 * v)),
})
add('negative-components-pass-through', {
  dcp: { ...forward, hueSatMap: uniformTable(6, 4, 1, [120, 1, 1]) },
  colours: inside.slice(0, 120).map(([r, g, b]) => [r, g - 0.25, b - 0.5]),
  expect: (q) => {
    const low = q.map((v) => Math.min(v, 0))
    return permute(q.map((v, i) => v - low[i])).map((v, i) => v + low[i])
  },
})
add('above-1-scales-by-the-top-division', {
  dcp: { ...forward, lookTable: uniformTable(36, 8, 16, [0, 1, 0.5]), hueSatMap: uniformTable(6, 4, 1, [120, 1, 1]) },
  colours: inside.slice(0, 120).map((q) => q.map((v) => 1 + 4 * v)),
  expect: (q) => permute(q).map((v) => 0.5 * v),
})
// Two calibrations, Standard A (2856 K) with no shift and D65 (6504 K) at 120°; the white found
// from the neutral by the profile's ColorMatrix (equal for both, so any white is exact).
for (const [label, xy] of [['warm-white-takes-illuminant-1', [0.5267, 0.4133]], ['cool-white-takes-illuminant-2', [0.299, 0.3149]], ['mid-white-mixes', [0.38, 0.38]]]) {
  const xyz = XYZ(...xy)
  const raw = apply(CAMERA, xyz)
  const neutral = raw.map((v) => v / Math.max(...raw))
  const n = (xy[0] - 0.332) / (0.1858 - xy[1])
  const kelvin = Math.min(50000, Math.max(1500, 449 * n ** 3 + 3525 * n ** 2 + 6823.3 * n + 5520.33))
  const w = kelvin <= 2856 ? 1 : kelvin >= 6504 ? 0 : (1 / kelvin - 1 / 6504) / (1 / 2856 - 1 / 6504)
  const shift = (1 - w) * 120
  add(`two-calibrations-${label}`, {
    dcp: {
      colorMatrix1: CAMERA, colorMatrix2: CAMERA, forwardMatrix1: SAME_FORWARD, forwardMatrix2: SAME_FORWARD,
      hueSatMap: { hue: 6, sat: 2, val: 1, data1: uniformTable(6, 2, 1, [0, 1, 1]).data, data2: uniformTable(6, 2, 1, [120, 1, 1]).data },
    },
    neutral,
    expect: (q) => {
      const [h, s, v] = hsv(q)
      return rgb([h + (shift * 6) / 360, s, v])
    },
    tolerance: 5e-5,
  })
}

rmSync(out, { recursive: true, force: true })
mkdirSync(out, { recursive: true })
const floats = (rows) => Buffer.from(Float32Array.from(rows.flat()).buffer)
const lines = []
for (const c of cases) {
  writeFileSync(join(out, `${c.name}.blob`), c.blob)
  writeFileSync(join(out, `${c.name}.in`), floats(c.colours.map((q) => apply(fromProPhoto, q))))
  writeFileSync(join(out, `${c.name}.expected`), floats(c.colours.map((q) => apply(fromProPhoto, c.expect(q)))))
  lines.push([c.name, c.colours.length, c.tolerance, ...DECODE, ...c.neutral].join(' '))
}
writeFileSync(join(out, 'cases.txt'), lines.join('\n') + '\n')
console.log(`${cases.length} camera profile cases in ${out}`)
