#!/usr/bin/env node
// The camera profile pipeline checked against what the DNG specification (1.7.1, chapter 6) says
// it must give, on synthetic colours through synthetic profiles of our own: no Adobe file. Writes
// one set of files per case for engine/test/host/camera_profile_test.cpp, which runs
// ffc_camera_profile_apply on them (engine/scripts/test-camera-profile.sh runs both).
//
// Each profile is written as a DCP (synthetic-profiles.mjs), read back by camera-profiles.mjs and
// turned into the blob the hosts get, so the reader and the blob writer are under test too. The
// expected outputs never come from the code under test:
//   - closed forms, on uniform tables: a ForwardMatrix or ColorMatrix equal to the decode's own
//     gives the input back; a 120° hue shift permutes ProPhoto's channels; saturation scale 0 gives
//     grey; value scales and exposure offsets scale linearly;
//   - reference.mjs, a second implementation written from the specification in double precision,
//     on non-uniform tables: a hue-dependent shift between grid points and across the hue wrap,
//     saturation- and value-dependent entries, an sRGB-encoded value axis, one-division axes, and
//     two calibrations with different matrices at an intermediate white;
//   - refusals: a blob whose table holds a NaN, which must be refused.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseDCP, parseLookXMP, profileBlob } from '../../render/camera-profiles.mjs'
import { syntheticDCP, syntheticLookXMP, uniformTable } from '../../render/synthetic-profiles.mjs'
import { XYZ, apply, bradford, fromProPhoto, inv, mul, rec2020, referenceProfile, D50, D65 } from './reference.mjs'

const out = resolve(process.argv[2] ?? join(fileURLToPath(new URL('../..', import.meta.url)), 'build', 'camera-profile-cases'))

// The decode's matrix, white-balanced camera RGB to the scene, rows adding to one (as
// ffc_image camera_matrix), and a ForwardMatrix that reads the camera exactly as it does.
const DECODE = [1.6, -0.5, -0.1, -0.2, 1.4, -0.2, 0.0, -0.4, 1.4]
const SAME_FORWARD = mul(bradford(D65, D50), mul(rec2020, DECODE))
const NEUTRAL = [0.52, 1, 0.71]
const CAMERA = [0.9, -0.3, -0.05, -0.4, 1.2, 0.2, -0.05, 0.12, 0.6] // some XYZ-to-camera matrix
const CAMERA_WARM = [0.75, -0.22, 0.02, -0.45, 1.3, 0.12, -0.1, 0.2, 0.7]
const FORWARD_WARM = mul([1.02, 0.03, -0.01, 0.01, 0.98, 0.02, -0.02, 0.01, 1.04], SAME_FORWARD)

// Colours in ProPhoto: a seeded spread over the cube, greys, primaries, black, and hues on both
// sides of the wrap at 0/6 (magenta-reds).
let seed = 20261205
const random = () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 2 ** 32)
const inside = [
  [0, 0, 0], [0.18, 0.18, 0.18], [1, 1, 1], [1, 0, 0], [0, 1, 0], [0, 0, 1], [0.9, 0.5, 0.1],
  [0.8, 0.1, 0.12], [0.8, 0.12, 0.1], [0.6, 0.05, 0.3], [0.6, 0.3, 0.02],
  ...Array.from({ length: 400 }, () => [random(), random(), random()]),
]
/** A table's entries from a function of its (value, hue, saturation) indices. */
const table = (hue, sat, val, entry) => ({
  hue, sat, val,
  data: Array.from({ length: val * hue * sat }, (_, i) => entry(Math.floor(i / (hue * sat)), Math.floor(i / sat) % hue, i % sat)).flat(),
})

const cases = []
/** A case: the DCP (and look) the hosts read, colours in ProPhoto and what each must become. */
function add(name, { dcp, look = null, neutral = NEUTRAL, colours = inside, expect, reference = false, tolerance = 2e-5, refuse = false }) {
  const parsedDCP = parseDCP(syntheticDCP(dcp)), parsedLook = look && parseLookXMP(syntheticLookXMP(look))
  let blob = profileBlob(parsedDCP, parsedLook)
  if (refuse) blob = refuse(blob)
  const scenes = colours.map((q) => apply(fromProPhoto, q))
  const model = reference && referenceProfile(parsedDCP, parsedLook, DECODE, neutral)
  const expected = refuse ? scenes : reference ? scenes.map(model.apply) : colours.map((q) => apply(fromProPhoto, expect(q)))
  cases.push({ name, blob, neutral, scenes, expected, tolerance: refuse ? -1 : tolerance })
}

const forward = { colorMatrix1: CAMERA, forwardMatrix1: SAME_FORWARD }
const permute = ([r, g, b]) => [b, r, g]

// Closed forms.
add('forward-matrix-equal-to-the-decode-is-identity', { dcp: forward, expect: (q) => q })
add('color-matrix-equal-to-the-decode-is-identity', {
  // XYZ to camera such that its inverse, unbalanced by the neutral, is the decode's matrix.
  dcp: { colorMatrix1: mul([NEUTRAL[0], 0, 0, 0, NEUTRAL[1], 0, 0, 0, NEUTRAL[2]], inv(mul(rec2020, DECODE))) },
  expect: (q) => q,
})
add('hue-sat-map-120-degrees-permutes-channels', { dcp: { ...forward, hueSatMap: uniformTable(6, 4, 1, [120, 1, 1]) }, expect: permute })
add('hue-sat-map-saturation-0-is-grey-at-the-maximum', {
  dcp: { ...forward, hueSatMap: uniformTable(90, 30, 1, [0, 0, 1]) },
  expect: (q) => Array(3).fill(Math.max(...q)),
})
add('baseline-exposure-offset-scales-linearly', { dcp: { ...forward, baselineExposureOffset: 1 }, expect: (q) => q.map((v) => 2 * v) })
add('look-table-value-scale-scales-linearly', { dcp: { ...forward, lookTable: uniformTable(36, 8, 16, [0, 1, 0.5]) }, expect: (q) => q.map((v) => 0.5 * v) })
add('adobe-color-look-after-the-dcp', {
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
for (const [label, xy] of [['warm-white-takes-illuminant-1', [0.5267, 0.4133]], ['cool-white-takes-illuminant-2', [0.299, 0.3149]]]) {
  const raw = apply(CAMERA, XYZ(...xy))
  add(`two-calibrations-${label}`, {
    dcp: {
      colorMatrix1: CAMERA, colorMatrix2: CAMERA, forwardMatrix1: SAME_FORWARD, forwardMatrix2: SAME_FORWARD,
      hueSatMap: { hue: 6, sat: 2, val: 1, data1: uniformTable(6, 2, 1, [0, 1, 1]).data, data2: uniformTable(6, 2, 1, [120, 1, 1]).data },
    },
    neutral: raw.map((v) => v / Math.max(...raw)),
    expect: label.startsWith('warm') ? (q) => q : permute,
  })
}

// Against the reference implementation, on tables that vary.
const wave = (i, n, low, high) => low + ((high - low) * (1 + Math.sin(i * 2.3 + n))) / 2
add('hue-dependent-shift-between-divisions-and-across-the-wrap', {
  // 6 hue divisions, shift rising by hue so that interpolation and the 5→0 wrap both show.
  dcp: { ...forward, hueSatMap: table(6, 2, 1, (v, h, s) => [-30 + 12 * h + 4 * s, 1, 1]) },
  reference: true,
  tolerance: 5e-5,
})
add('saturation-and-value-dependent-look-table', {
  // At saturation 0 a colour is grey and its hue undefined (float noise picks one), so there, as in
  // every real profile, the entries do not depend on hue.
  dcp: {
    ...forward,
    lookTable: table(5, 4, 6, (v, h, s) =>
      s === 0 ? [0, 1, wave(v, 3, 0.7, 1.25)] : [wave(h, 1, -25, 25), wave(s + 2 * h, 2, 0.6, 1.4), wave(v + h, 3, 0.7, 1.25)]),
  },
  reference: true,
  tolerance: 5e-5,
})
add('srgb-encoded-value-axis', {
  // Value scales at most 1, so an encoded value times its scale stays within the curve's 0–1.
  dcp: { ...forward, lookTable: table(4, 3, 8, (v, h, s) => [wave(h + v, 4, -15, 15), wave(s, 5, 0.8, 1.2), wave(v, 6, 0.55, 1)]), lookTableEncoding: 1 },
  reference: true,
  tolerance: 3e-4, // the hosts read the curve from 4,097 samples; the reference computes it
})
add('one-division-hue-and-value', {
  dcp: { ...forward, hueSatMap: table(1, 5, 1, (v, h, s) => [8 * s - 10, 1 - 0.1 * s, 1 + 0.05 * s]) },
  reference: true,
  tolerance: 5e-5,
})
for (const xy of [[0.38, 0.38], [0.36, 0.36], [0.33, 0.345]]) {
  // Two calibrations with different matrices and tables; the white between them, so every part
  // mixes by the white's inverse temperature.
  const mixCamera = CAMERA.map((v, i) => 0.5 * (v + CAMERA_WARM[i]))
  const raw = apply(mixCamera, XYZ(...xy))
  add(`two-calibrations-different-matrices-at-${xy.join('-')}`, {
    dcp: {
      colorMatrix1: CAMERA_WARM, colorMatrix2: CAMERA, forwardMatrix1: FORWARD_WARM, forwardMatrix2: SAME_FORWARD,
      hueSatMap: { hue: 8, sat: 3, val: 1, data1: table(8, 3, 1, (v, h, s) => [5 * h - 20, 1.1 - 0.1 * s, 1]).data, data2: table(8, 3, 1, (v, h, s) => [-3 * h, 0.9 + 0.1 * s, 1.05]).data },
    },
    neutral: raw.map((v) => v / Math.max(...raw)),
    reference: true,
    tolerance: 5e-5,
  })
}
add('two-calibrations-without-forward-matrices', {
  dcp: { colorMatrix1: CAMERA_WARM, colorMatrix2: CAMERA, illuminant1: 17, illuminant2: 21 },
  neutral: apply(CAMERA, XYZ(0.36, 0.37)).map((v, _, raw) => v / Math.max(...raw)),
  reference: true,
  tolerance: 5e-5,
})
// Refused: a table entry that is not a number.
add('a-nan-table-entry-is-refused', {
  dcp: { ...forward, hueSatMap: uniformTable(6, 4, 1, [120, 1, 1]) },
  colours: inside.slice(0, 4),
  refuse: (blob) => {
    const copy = Buffer.from(blob)
    // The first step's first entry: header 28 + 4 matrices × 72, the step count, kind and 4 words.
    copy.writeFloatLE(NaN, 28 + 4 * 72 + 4 + 4 + 16)
    return copy
  },
})

rmSync(out, { recursive: true, force: true })
mkdirSync(out, { recursive: true })
const floats = (rows) => Buffer.from(Float32Array.from(rows.flat()).buffer)
const lines = []
for (const c of cases) {
  writeFileSync(join(out, `${c.name}.blob`), c.blob)
  writeFileSync(join(out, `${c.name}.in`), floats(c.scenes))
  writeFileSync(join(out, `${c.name}.expected`), floats(c.expected))
  lines.push([c.name, c.scenes.length, c.tolerance, ...DECODE, ...c.neutral].join(' '))
}
writeFileSync(join(out, 'cases.txt'), lines.join('\n') + '\n')
console.log(`${cases.length} camera profile cases in ${out}`)
