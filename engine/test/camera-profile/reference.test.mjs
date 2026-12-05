// The second implementation (reference.mjs) against closed forms, so its expected values for
// cases.mjs's non-uniform tables are worth trusting. Runs without Docker.
// Run: node --test engine/test/camera-profile/
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseDCP } from '../../render/camera-profiles.mjs'
import { syntheticDCP, uniformTable } from '../../render/synthetic-profiles.mjs'
import { D50, D65, XYZ, apply, bradford, fromProPhoto, mul, rec2020, referenceProfile, sample, srgbDecode, srgbEncode } from './reference.mjs'

const DECODE = [1.6, -0.5, -0.1, -0.2, 1.4, -0.2, 0.0, -0.4, 1.4]
const SAME_FORWARD = mul(bradford(D65, D50), mul(rec2020, DECODE))
const CAMERA = [0.9, -0.3, -0.05, -0.4, 1.2, 0.2, -0.05, 0.12, 0.6]
const colours = [[0.9, 0.5, 0.1], [0.2, 0.7, 0.4], [0.3, 0.1, 0.8], [0.6, 0.6, 0.6], [0.8, 0.1, 0.12]]
// The DCP stores matrices as rationals over 10^6, which moves them by up to 5e-7.
const RATIONAL = 2e-6
const profile = (dcp, neutral = [0.52, 1, 0.71]) => referenceProfile(parseDCP(syntheticDCP(dcp)), null, DECODE, neutral)
const near = (a, b, tolerance, label) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) <= tolerance, `${label}: ${a} against ${b}`))

test('a ForwardMatrix equal to the decode, and a 120° hue shift, give the identity and a permutation', () => {
  const identity = profile({ colorMatrix1: CAMERA, forwardMatrix1: SAME_FORWARD })
  const rotated = profile({ colorMatrix1: CAMERA, forwardMatrix1: SAME_FORWARD, hueSatMap: uniformTable(6, 4, 1, [120, 1, 1]) })
  for (const q of colours) {
    const scene = apply(fromProPhoto, q)
    near(identity.apply(scene), scene, RATIONAL, 'identity')
    near(rotated.apply(scene), apply(fromProPhoto, [q[2], q[0], q[1]]), RATIONAL, 'permutation')
  }
})

test('the lookup interpolates between divisions, wraps the hue axis and clamps the others', () => {
  // Hue shift = 10 × hue division over 6 divisions: halfway between 2 and 3 is 25, between 5 and
  // the wrap back to 0 is 25 again; saturation past the top is the top.
  const t = { hue: 6, sat: 2, val: 1 }
  const entries = Array.from({ length: 6 }, (_, h) => [[10 * h, 1, 1], [10 * h, 2, 1]]).flat(2)
  assert.deepEqual(sample(t, entries, 2.5, 0, 0).map((v) => +v.toFixed(9)), [25, 1, 1])
  assert.deepEqual(sample(t, entries, 5.5, 0, 0).map((v) => +v.toFixed(9)), [25, 1, 1])
  assert.deepEqual(sample(t, entries, 0, 0.25, 0).map((v) => +v.toFixed(9)), [0, 1.25, 1])
  assert.deepEqual(sample({ hue: 1, sat: 2, val: 1 }, [7, 1, 1, 7, 3, 1], 4.2, 0.5, 0), [7, 2, 1])
})

test('the sRGB curve and its inverse meet', () => {
  for (const x of [0, 0.002, 0.01, 0.18, 0.5, 1]) assert.ok(Math.abs(srgbDecode(srgbEncode(x)) - x) < 1e-12)
})

test('two calibrations mix by the inverse temperature of the white found with the ColorMatrices', () => {
  // Equal ColorMatrices: the white is exactly the one the neutral was made from.
  for (const [xy, kelvin] of [[[0.3127, 0.329], 6504], [[0.4476, 0.4074], 2856]]) {
    const raw = apply(CAMERA, XYZ(...xy))
    const model = profile({ colorMatrix1: CAMERA, colorMatrix2: CAMERA, forwardMatrix1: SAME_FORWARD, forwardMatrix2: SAME_FORWARD }, raw.map((v) => v / Math.max(...raw)))
    assert.ok(Math.abs(model.kelvin - kelvin) < 5, `${xy}: ${model.kelvin} K`)
  }
})
