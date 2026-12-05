// A second, deliberately plain implementation of the camera profile pipeline, written from the DNG
// specification (1.7.1, chapter 6) and the contract (engine/request/README.md, "The camera
// profile"), not from ImmichCameraProfile.cpp: double precision throughout, the exact sRGB curve
// rather than tables, and one generic trilinear lookup over (hue, saturation, value) with the hue
// axis wrapping. cases.mjs computes the expected outputs of its non-uniform cases with it, and
// reference.test.mjs checks it against closed forms. It reads a profile as the parsed DCP (and
// look) of camera-profiles.mjs, not as a blob.
import { illuminantKelvin } from '../../render/camera-profiles.mjs'

// 3×3 matrices by rows.
export const mul = (a, b) => Array.from({ length: 9 }, (_, i) => [0, 1, 2].reduce((s, k) => s + a[Math.floor(i / 3) * 3 + k] * b[k * 3 + (i % 3)], 0))
export const apply = (m, v) => [0, 1, 2].map((r) => m[r * 3] * v[0] + m[r * 3 + 1] * v[1] + m[r * 3 + 2] * v[2])
export function inv(m) {
  const [a, b, c, d, e, f, g, h, i] = m
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g)
  return [e * i - f * h, c * h - b * i, b * f - c * e, f * g - d * i, a * i - c * g, c * d - a * f, d * h - e * g, b * g - a * h, a * e - b * d].map((v) => v / det)
}
export const XYZ = (x, y) => [x / y, 1, (1 - x - y) / y]
export function rgbToXYZ([rx, ry, gx, gy, bx, by, wx, wy]) {
  const p = [XYZ(rx, ry), XYZ(gx, gy), XYZ(bx, by)]
  const m = [p[0][0], p[1][0], p[2][0], p[0][1], p[1][1], p[2][1], p[0][2], p[1][2], p[2][2]]
  const s = apply(inv(m), XYZ(wx, wy))
  return m.map((v, i) => v * s[i % 3])
}
export function bradford([sx, sy], [dx, dy]) {
  const m = [0.8951, 0.2664, -0.1614, -0.7502, 1.7135, 0.0367, 0.0389, -0.0685, 1.0296]
  const s = apply(m, XYZ(sx, sy)), d = apply(m, XYZ(dx, dy))
  return mul(inv(m), mul([d[0] / s[0], 0, 0, 0, d[1] / s[1], 0, 0, 0, d[2] / s[2]], m))
}
export const D50 = [0.3457, 0.3585], D65 = [0.3127, 0.329]
export const rec2020 = rgbToXYZ([0.708, 0.292, 0.17, 0.797, 0.131, 0.046, ...D65])
export const proPhoto = rgbToXYZ([0.7347, 0.2653, 0.1596, 0.8404, 0.0366, 0.0001, ...D50])
/** Scene (linear Rec. 2020, D65) to linear ProPhoto (D50), and back. */
export const toProPhoto = mul(inv(proPhoto), mul(bradford(D65, D50), rec2020))
export const fromProPhoto = inv(toProPhoto)

const mcCamy = ([x, y]) => {
  const n = (x - 0.332) / (0.1858 - y)
  return 449 * n ** 3 + 3525 * n ** 2 + 6823.3 * n + 5520.33
}
export const srgbEncode = (x) => (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055)
export const srgbDecode = (x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)

// The hexcone HSV of DNG_RGBtoHSV: hue 0 to 6, saturation and value 0 to 1.
export function hsv([r, g, b]) {
  const v = Math.max(r, g, b), gap = v - Math.min(r, g, b)
  if (!(gap > 0)) return [0, 0, v]
  let h = r === v ? (g - b) / gap : g === v ? 2 + (b - r) / gap : 4 + (r - g) / gap
  if (h < 0) h += 6
  return [h, gap / v, v]
}
export function rgb([h, s, v]) {
  if (!(s > 0)) return [v, v, v]
  h = ((h % 6) + 6) % 6
  const i = Math.floor(h), f = h - i, p = v * (1 - s), q = v * (1 - s * f), t = v * (1 - s * (1 - f))
  return [[v, t, p], [q, v, p], [p, v, t], [p, q, v], [t, p, v], [v, p, q]][i]
}

/**
 * A table's (hue shift, saturation scale, value scale) at (hue 0–6, saturation, encoded value),
 * by trilinear interpolation between its divisions: the hue axis wraps (its last division is
 * followed by its first), the others are clamped to their ends. One division in an axis is that
 * axis's only value. Entries are stored value slowest, saturation fastest.
 */
export function sample({ hue, sat, val }, entries, h, s, v) {
  const axis = (position, divisions, wraps) => {
    if (divisions < 2) return [[0, 1]]
    if (wraps) {
      const x = (position * divisions) / 6
      const i = Math.floor(x), f = x - i
      return [[((i % divisions) + divisions) % divisions, 1 - f], [(((i + 1) % divisions) + divisions) % divisions, f]]
    }
    const x = Math.min(Math.max(position, 0), 1) * (divisions - 1)
    const i = Math.min(Math.floor(x), divisions - 2), f = x - i
    return [[i, 1 - f], [i + 1, f]]
  }
  const out = [0, 0, 0]
  for (const [vi, vw] of axis(v, val, false))
    for (const [hi, hw] of axis(h, hue, true))
      for (const [si, sw] of axis(s, sat, false)) {
        const at = ((vi * hue + hi) * sat + si) * 3
        for (let c = 0; c < 3; c++) out[c] += vw * hw * sw * entries[at + c]
      }
  return out
}

/** One table applied to ProPhoto, as the contract has it: negative parts kept aside, no clipping. */
function applyTable(table, entries, p) {
  const low = p.map((x) => Math.min(x, 0)), q = p.map((x, i) => x - low[i])
  const [h, s, v] = hsv(q)
  const top = Math.min(v, 1)
  const encoded = table.encoding === 1 ? srgbEncode(top) : top
  const [shift, satScale, valScale] = sample(table, entries, h, s, encoded)
  let value
  if (table.encoding === 1) value = v > 1 ? v * srgbDecode(valScale) : srgbDecode(Math.max(0, encoded * valScale))
  else value = v * valScale
  return rgb([h + (shift * 6) / 360, Math.min(s * satScale, 1), value]).map((x, i) => x + low[i])
}

/**
 * The profile applied to scene colours (linear Rec. 2020), for an original decoded with `decode`
 * (white-balanced camera RGB to the scene) at camera neutral `neutral`. `dcp` and `look` are as
 * camera-profiles.mjs parses them.
 */
export function referenceProfile(dcp, look, decode, neutral) {
  let k1 = illuminantKelvin(dcp.illuminant1), k2 = dcp.colorMatrix2 ? illuminantKelvin(dcp.illuminant2) : 0
  if (!k2) k2 = k1
  let [cmLow, cmHigh, fmLow, fmHigh, hsmLow, hsmHigh] = [
    dcp.colorMatrix1, dcp.colorMatrix2 ?? dcp.colorMatrix1, dcp.forwardMatrix1 ?? dcp.forwardMatrix2, dcp.forwardMatrix2 ?? dcp.forwardMatrix1,
    dcp.hueSatMap?.data[0], dcp.hueSatMap?.data[1] ?? dcp.hueSatMap?.data[0],
  ]
  if (k1 > k2) {
    ;[k1, k2] = [k2, k1]
    ;[cmLow, cmHigh, fmLow, fmHigh, hsmLow, hsmHigh] = [cmHigh, cmLow, fmHigh, fmLow, hsmHigh, hsmLow]
  }
  const weight = (kelvin) => (k1 === k2 || kelvin <= k1 ? 1 : kelvin >= k2 ? 0 : (1 / kelvin - 1 / k2) / (1 / k1 - 1 / k2))
  const mix = (a, b, w) => a.map((x, i) => w * x + (1 - w) * b[i])
  // The white: XYZ to camera at the white's own temperature sends it to the neutral.
  let kelvin = 5000, white = D50
  for (let pass = 0; pass < 20; pass++) {
    const xyz = apply(inv(mix(cmLow, cmHigh, weight(kelvin))), neutral)
    white = [xyz[0] / (xyz[0] + xyz[1] + xyz[2]), xyz[1] / (xyz[0] + xyz[1] + xyz[2])]
    const next = Math.min(50000, Math.max(1500, mcCamy(white)))
    const settled = Math.abs(next - kelvin) < 0.5
    kelvin = next
    if (settled) break
  }
  const w = weight(kelvin)
  let cameraToD50
  if (fmLow) {
    const fm = mix(fmLow, fmHigh, w), one = apply(fm, [1, 1, 1]), d50 = XYZ(...D50)
    cameraToD50 = fm.map((x, i) => (x * d50[Math.floor(i / 3)]) / one[Math.floor(i / 3)])
  } else {
    const m = mul(bradford(white, D50), mul(inv(mix(cmLow, cmHigh, w)), [neutral[0], 0, 0, 0, neutral[1], 0, 0, 0, neutral[2]]))
    const y = m[3] + m[4] + m[5]
    cameraToD50 = m.map((x) => x / y)
  }
  const toProfile = mul(inv(proPhoto), mul(cameraToD50, inv(decode)))
  const steps = []
  if (dcp.hueSatMap) steps.push((p) => applyTable(dcp.hueSatMap, mix(hsmLow, hsmHigh, w), p))
  if (dcp.baselineExposureOffset) steps.push((p) => p.map((x) => x * 2 ** dcp.baselineExposureOffset))
  if (dcp.lookTable) steps.push((p) => applyTable(dcp.lookTable, dcp.lookTable.data[0], p))
  if (look) steps.push((p) => applyTable(look.lookTable, look.lookTable.data[0], p))
  return {
    kelvin,
    weight: w,
    apply: (scene) => apply(fromProPhoto, steps.reduce((p, step) => step(p), apply(toProfile, scene))),
  }
}
