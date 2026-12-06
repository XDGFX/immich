// A second implementation of our stages, in double precision, written from what
// engine/request/README.md and the stages' comments say they do: the per-pixel stages in Fotufilm's
// kernels (Immich/Stages.h) and the scene pass (Immich/Detail.h, Immich/DetailPlan.h). cases.mjs
// checks the real code against it; reference.test.mjs checks it against closed forms first.
import { BAND_CENTRES, CURVE_SAMPLES, SLOTS } from '../../request/immich-controls.mjs'

const P3 = [0.2289746, 0.6917385, 0.0792869]
const REC2020 = [0.2627, 0.678, 0.0593]
const luminance = (weights, [r, g, b]) => weights[0] * r + weights[1] * g + weights[2] * b
const smoothstep = (t) => {
  const s = Math.min(1, Math.max(0, t))
  return s * s * (3 - 2 * s)
}
const srgbEncode = (v) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055)
const srgbDecode = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)

/** HSV hue (degrees) and saturation; a grey is hue 0, saturation 0. */
export function hueOf([r, g, b]) {
  const top = Math.max(r, g, b), bottom = Math.min(r, g, b), chroma = top - bottom
  if (chroma <= 0 || top <= 0) return { hue: 0, saturation: 0 }
  let h = top === r ? (g - b) / chroma : top === g ? (b - r) / chroma + 2 : (r - g) / chroma + 4
  h *= 60
  if (h < 0) h += 360
  return { hue: h, saturation: Math.min(chroma / top, 1) }
}

/** Each band's weight at a hue: 1 at its centre, falling by a smoothstep to 0 at its neighbours'. */
export function bandWeights(hue) {
  return BAND_CENTRES.map((centre, k) => {
    const before = k === 0 ? BAND_CENTRES[7] - 360 : BAND_CENTRES[k - 1]
    const after = k === 7 ? BAND_CENTRES[0] + 360 : BAND_CENTRES[k + 1]
    let d = hue - centre
    if (d > 180) d -= 360
    if (d < -180) d += 360
    return smoothstep(1 - (d >= 0 ? d / (after - centre) : -d / (centre - before)))
  })
}

const banded = (slots, hue, base, stride) => bandWeights(hue).reduce((sum, w, k) => sum + w * slots[base + k * stride], 0)

/** Calibration: the slots' matrix on Rec. 2020, then the shadow tint by metered light. */
export function calibrate(slots, rgb, exposureGain = 1) {
  if (!slots[SLOTS.calibrationOn]) return rgb
  const m = (i) => slots[SLOTS.calibration + i]
  const t = [0, 1, 2].map((r) => m(3 * r) * rgb[0] + m(3 * r + 1) * rgb[1] + m(3 * r + 2) * rgb[2])
  const metered = (luminance(REC2020, t) * exposureGain) / 0.18
  const tint = m(9) * (1 - smoothstep((metered - 1 / 32) / (0.25 - 1 / 32)))
  return [t[0] * (1 + 0.1 * tint), t[1] * (1 - 0.2 * tint), t[2] * (1 + 0.1 * tint)]
}

export function toneCurve(slots, rgb) {
  if (!slots[SLOTS.curveOn]) return rgb
  return rgb.map((value, channel) => {
    const encoded = srgbEncode(Math.max(value, 0)), inside = Math.min(encoded, 1)
    const position = inside * (CURVE_SAMPLES - 1)
    const i = Math.min(Math.max(Math.floor(position), 0), CURVE_SAMPLES - 2)
    const base = SLOTS.curve + channel * CURVE_SAMPLES + i
    const curved = slots[base] + (position - i) * (slots[base + 1] - slots[base]) + (encoded - inside)
    return srgbDecode(curved) + Math.min(value, 0)
  })
}

export function hsl(slots, rgb) {
  if (!slots[SLOTS.hslOn]) return rgb
  const { hue, saturation } = hueOf(rgb)
  const shift = (banded(slots, hue, SLOTS.hsl, 3) * Math.PI) / 180
  const scale = 1 + banded(slots, hue, SLOTS.hsl + 1, 3)
  const stops = banded(slots, hue, SLOTS.hsl + 2, 3) * 1.5 * saturation
  // Turned in the plane across the grey axis, in an orthonormal basis of it (red's direction, and
  // green less blue), positive from red toward yellow.
  const mean = (rgb[0] + rgb[1] + rgb[2]) / 3
  const e1 = [2, -1, -1].map((v) => v / Math.sqrt(6)), e2 = [0, 1, -1].map((v) => v / Math.SQRT2)
  const d = rgb.map((v) => v - mean)
  const a = dot(d, e1), b = dot(d, e2)
  const [a2, b2] = [a * Math.cos(shift) - b * Math.sin(shift), a * Math.sin(shift) + b * Math.cos(shift)]
  const turned = e1.map((_, i) => mean + a2 * e1[i] + b2 * e2[i])
  // Moved along the grey axis to the colour's own luminance.
  const y = luminance(P3, rgb)
  const level = turned.map((v) => v + y - luminance(P3, turned))
  // Its chroma about y cut back, only as far as lifts its lowest channel to the floor.
  const floor = Math.min(0, ...rgb), lowest = Math.min(...level)
  const fit = lowest < floor ? (y - floor) / (y - lowest) : 1
  return level.map((v) => (y + (v - y) * fit * scale) * 2 ** stops)
}

const dot = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2]

export function blackAndWhite(slots, rgb) {
  if (!slots[SLOTS.mixOn]) return rgb
  const { hue, saturation } = hueOf(rgb)
  const grey = luminance(P3, rgb) * 2 ** (banded(slots, hue, SLOTS.mix, 1) * saturation)
  return [grey, grey, grey]
}

export function splitToning(slots, rgb) {
  if (!slots[SLOTS.toningOn]) return rgb
  const t = (i) => slots[SLOTS.toning + i]
  const tone = Math.sqrt(Math.min(1, Math.max(0, luminance(P3, rgb))))
  const pivot = 0.5 - 0.35 * t(6)
  const high = smoothstep((tone - (pivot - 0.3)) / 0.6)
  return rgb.map((v, c) => v * ((1 - high) * t(c) + high * t(3 + c)))
}

export function vignette(slots, rgb, x, y, width, height) {
  if (!slots[SLOTS.vignetteOn]) return rgb
  const [amount, midpoint, roundness, feather, highlights, style] = [0, 1, 2, 3, 4, 5].map((i) => slots[SLOTS.vignette + i])
  const fx = ((x + slots[0] + 0.5) / width) * 2 - 1, fy = ((y + slots[1] + 0.5) / height) * 2 - 1
  const ellipse = Math.sqrt((fx * fx + fy * fy) / 2)
  const s = Math.min(width, height)
  const circle = Math.hypot((fx * width) / s, (fy * height) / s) / Math.hypot(width / s, height / s)
  const box = Math.max(Math.abs(fx), Math.abs(fy))
  const distance = roundness >= 0 ? ellipse + roundness * (circle - ellipse) : ellipse - roundness * (box - ellipse)
  const spread = 0.05 + 0.6 * feather, centre = 0.25 + 0.6 * midpoint
  const reach = smoothstep((distance - (centre - spread / 2)) / spread)
  if (style === 3) return rgb.map((v) => v + ((amount < 0 ? 0 : 1) - v) * Math.abs(amount) * reach)
  const bright = Math.min(1, Math.max(0, style === 1 ? Math.max(...rgb) : luminance(P3, rgb)))
  const factor = 1 + amount * reach
  const spared = amount < 0 ? factor + (1 - factor) * highlights * bright : factor
  return rgb.map((v) => v * spared)
}

/** The finishing stages, in order. */
export const finish = (slots, rgb, x, y, width, height) =>
  vignette(slots, splitToning(slots, blackAndWhite(slots, hsl(slots, toneCurve(slots, rgb)))), x, y, width, height)

// The scene pass.

export const DETAIL = {
  noiseLuminance: 0, noiseLuminanceDetail: 1, noiseLuminanceContrast: 2, noiseColour: 3, noiseColourDetail: 4,
  noiseColourSmoothness: 5, texture: 6, clarity: 7, dehaze: 8, sharpenAmount: 9, sharpenRadius: 10,
  sharpenDetail: 11, sharpenMasking: 12, halationAmount: 13, halationRadius: 14, halationColour: 15,
}

const taps = (sigma) => Math.max(1, Math.ceil(3 * sigma))
const gridSize = (sigma, width, height) => {
  const stride = sigma >= 8 ? 8 : sigma >= 4 ? 4 : sigma >= 2 ? 2 : 1
  const gs = stride === 1 ? sigma : Math.sqrt(Math.max((sigma * sigma) / (stride * stride) - 0.25, 0.0625))
  return { stride, width: Math.ceil(width / stride), height: Math.ceil(height / stride), sigma: gs }
}

/** A Gaussian of sigma over `taps(sigma)` either side, renormalised where taps leave the plane. */
export function blur(plane, width, height, sigma) {
  const r = taps(sigma)
  const kernel = Array.from({ length: 2 * r + 1 }, (_, i) => Math.exp(-((i - r) ** 2) / (2 * sigma * sigma)))
  const pass = (source, horizontal) => {
    const out = new Float64Array(width * height)
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        let sum = 0, weight = 0
        for (let k = -r; k <= r; k++) {
          const px = horizontal ? x + k : x, py = horizontal ? y : y + k
          if (px < 0 || py < 0 || px >= width || py >= height) continue
          sum += kernel[k + r] * source[py * width + px]
          weight += kernel[k + r]
        }
        out[y * width + x] = sum / weight
      }
    return out
  }
  return pass(pass(plane, true), false)
}

/** A grid of a frame plane: cells of `stride` averaged, blurred, read back bilinearly at a pixel. */
function grid(plane, width, height, sigma) {
  const size = gridSize(sigma, width, height)
  const sums = new Float64Array(size.width * size.height), counts = new Float64Array(size.width * size.height)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const cell = Math.floor(y / size.stride) * size.width + Math.floor(x / size.stride)
      sums[cell] += plane[y * width + x]
      counts[cell]++
    }
  const blurred = blur(sums.map((s, i) => s / counts[i]), size.width, size.height, size.sigma)
  const at = (gx, gy) =>
    blurred[Math.min(Math.max(gy, 0), size.height - 1) * size.width + Math.min(Math.max(gx, 0), size.width - 1)]
  return (x, y) => {
    const sx = (x + 0.5) / size.stride - 0.5, sy = (y + 0.5) / size.stride - 0.5
    const x0 = Math.floor(sx), y0 = Math.floor(sy), tx = sx - x0, ty = sy - y0
    const top = at(x0, y0) + tx * (at(x0 + 1, y0) - at(x0, y0))
    const bottom = at(x0, y0 + 1) + tx * (at(x0 + 1, y0 + 1) - at(x0, y0 + 1))
    return top + ty * (bottom - top)
  }
}

const soft = (z, limit) => {
  const c = Math.min(3, Math.max(-3, z / limit))
  return (limit * c * (27 + c * c)) / (27 + 9 * c * c)
}

/**
 * The masks' light and colour at one pixel (README.md "Version 5: masks"), in scene light: `at(field)`
 * is the pixel's local amount of a masks.mjs LOCAL_FIELDS field.
 */
export function localStage([r, g, b], at, exposureGain) {
  const gains = ['whiteBalanceRed', 'whiteBalanceGreen', 'whiteBalanceBlue'].map((f) => 2 ** (at(f) + at('exposure')))
  let rgb = [r * gains[0], g * gains[1], b * gains[2]]
  const t = Math.log2(Math.max((luminance(REC2020, rgb) * exposureGain) / 0.18, 1e-6))
  const tone = 3 * (at('highlights') * smoothstep(t / 6) + at('shadows') * smoothstep(-t / 6))
  const after = t + tone
  const stops = tone + at('contrast') * 2 * soft(after / 4, 1) + at('whites') * 1.5 * smoothstep((after - 1) / 3)
    + at('blacks') * 1.5 * smoothstep((-2 - after) / 4)
  rgb = rgb.map((v) => v * 2 ** stops)
  let y = luminance(REC2020, rgb)
  const chroma = Math.max(0, 1 + at('saturation'))
  rgb = rgb.map((v) => y + chroma * (v - y))
  if (at('hue') !== 0) {
    // Rodrigues about the neutral axis, then the luminance put back and the chroma fitted.
    const angle = (Math.min(180, Math.max(-180, at('hue'))) * Math.PI) / 180
    const mean = (rgb[0] + rgb[1] + rgb[2]) / 3, d = rgb.map((v) => v - mean)
    const k = Math.sin(angle) / Math.sqrt(3)
    const cross = [d[2] - d[1], d[0] - d[2], d[1] - d[0]]
    const turned = d.map((dv, c) => mean + dv * Math.cos(angle) + cross[c] * k)
    y = luminance(REC2020, rgb)
    const lift = y - luminance(REC2020, turned)
    const level = turned.map((v) => v + lift)
    const floor = Math.min(0, ...rgb), lowest = Math.min(...level)
    const fit = lowest < floor ? Math.min(1, Math.max(0, (y - floor) / Math.max(y - lowest, 1e-20))) : 1
    rgb = level.map((v) => y + (v - y) * fit)
  }
  return ['swatchRed', 'swatchGreen', 'swatchBlue'].map((f, c) => rgb[c] * Math.max(0, 1 + at(f)))
}

/**
 * The scene pass over a whole frame (RGBA, `width` × `height`), rendered at `scale`, with
 * `values` in DETAIL order. `masks`, when given, is { weights (one plane a mask), values (one LOCAL
 * array a mask), fields (LOCAL_FIELDS), exposureGain }. Returns new RGBA.
 */
export function scenePass(rgba, width, height, scale, values, masks = null) {
  const v = (name) => values[DETAIL[name]]
  const n = width * height
  const local = (field, i) => (masks ? masks.weights.reduce((sum, plane, m) => sum + plane[i] * masks.values[m][masks.fields.indexOf(field)], 0) : 0)
  const uses = (field) => (masks ? masks.values.some((row) => row[masks.fields.indexOf(field)] !== 0) : false)
  const clamp = (value, low, high) => Math.min(high, Math.max(low, value))
  const channel = (source, c) => Float64Array.from({ length: n }, (_, i) => source[4 * i + c])
  const [r, g, b] = [0, 1, 2].map((c) => channel(rgba, c))
  const y = r.map((_, i) => luminance(REC2020, [r[i], g[i], b[i]]))
  const shortest = Math.min(width, height)

  // Colour noise: a ratio of blurs.
  let chroma = [r, g, b]
  if (v('noiseColour') > 0) {
    const sigma = Math.max(0.5, (1 + 4 * v('noiseColour') * (0.5 + v('noiseColourSmoothness'))) * scale)
    const yb = blur(y, width, height, sigma)
    const mix = Math.min(1, 2 * v('noiseColour')) * (1 - 0.5 * v('noiseColourDetail'))
    chroma = [r, g, b].map((plane) => {
      const pb = blur(plane, width, height, sigma)
      return plane.map((value, i) => value + mix * ((pb[i] / Math.max(yb[i], 1e-12)) * y[i] - value))
    })
  }
  // Luminance noise: the guided filter on log2 luminance.
  const ell = y.map((value) => Math.log2(Math.max(value, 1e-7)))
  let level = ell
  if (v('noiseLuminance') > 0 || uses('noise')) {
    const sigma = Math.max(0.5, 1.5 * scale)
    const mean = blur(ell, width, height, sigma), square = blur(ell.map((e) => e * e), width, height, sigma)
    const amount = (i) => clamp(v('noiseLuminance') + local('noise', i), 0, 1)
    const a = mean.map((m, i) => {
      const noise = 0.35 * amount(i)
      const epsilon = Math.max(noise * noise * (1.25 - v('noiseLuminanceDetail')), 1e-8)
      const variance = Math.max(square[i] - m * m, 0)
      return variance / (variance + epsilon)
    })
    const am = blur(a, width, height, sigma), bm = blur(a.map((ai, i) => mean[i] - ai * mean[i]), width, height, sigma)
    level = ell.map((e, i) => {
      if (!(amount(i) > 0)) return e
      const guided = am[i] * e + bm[i]
      return guided + 0.5 * v('noiseLuminanceContrast') * (e - guided)
    })
    chroma = chroma.map((plane) => plane.map((value, i) => value * 2 ** (level[i] - ell[i])))
  }
  // Dehaze, from the frame's own grid of its darkest channel and luminance.
  const index = (i) => [i % width, Math.floor(i / width)]
  let shaped = chroma
  if (v('dehaze') !== 0 || uses('dehaze')) {
    const sigma = Math.max(1, 0.03 * shortest)
    const darkest = grid(r.map((_, i) => Math.min(r[i], g[i], b[i])), width, height, sigma)
    const brightest = grid(y, width, height, sigma)
    shaped = chroma.map((plane) =>
      plane.map((value, i) => {
        const amount = clamp(v('dehaze') + local('dehaze', i), -1, 1)
        if (amount === 0) return value
        const dark = darkest(...index(i)), bright = Math.max(brightest(...index(i)), 1e-12)
        const share = Math.min(1, Math.max(0, dark / bright))
        if (amount < 0) return value + 0.6 * -amount * (bright - value)
        const cleared = (value - 0.9 * amount * dark) / Math.max(1 - 0.9 * amount * share, 0.1)
        return value >= 0 ? Math.max(cleared, 0) : value
      }),
    )
  }
  // Texture, clarity and sharpening, as stops of luminance.
  const stops = new Float64Array(n)
  if (v('texture') !== 0 || uses('texture')) {
    const fine = blur(level, width, height, Math.max(0.5, 1.5 * scale)), coarse = blur(level, width, height, Math.max(1, 6 * scale))
    for (let i = 0; i < n; i++) stops[i] += clamp(v('texture') + local('texture', i), -2, 2) * soft(fine[i] - coarse[i], 0.5)
  }
  if (v('clarity') !== 0 || uses('clarity')) {
    const broad = grid(y, width, height, Math.max(1, 0.008 * shortest))
    for (let i = 0; i < n; i++)
      stops[i] += clamp(v('clarity') + local('clarity', i), -2, 2) * 0.7 * soft(level[i] - Math.log2(Math.max(broad(...index(i)), 1e-7)), 1)
  }
  if (v('sharpenAmount') > 0 || uses('sharpness')) {
    const sigma = Math.max(0.25, v('sharpenRadius') * scale)
    const blurred = blur(level, width, height, sigma)
    const at = (x, yy) => blurred[Math.min(Math.max(yy, 0), height - 1) * width + Math.min(Math.max(x, 0), width - 1)]
    const threshold = 0.3 * v('sharpenMasking')
    for (let i = 0; i < n; i++) {
      const [x, yy] = index(i)
      const high = level[i] - blurred[i]
      const slope = Math.hypot((at(x + 1, yy) - at(x - 1, yy)) / 2, (at(x, yy + 1) - at(x, yy - 1)) / 2) * Math.max(sigma, 1)
      const mask = v('sharpenMasking') > 0 ? smoothstep((slope - threshold) / Math.max(threshold, 1e-3)) : 1
      const d = v('sharpenDetail')
      stops[i] += clamp(v('sharpenAmount') + local('sharpness', i), -1, 2.5) * mask * (d * soft(high, 1) + (1 - d) * soft(high, 0.15))
    }
  }
  shaped = shaped.map((plane) => plane.map((value, i) => value * 2 ** stops[i]))
  // Halation, from the frame's own grid of each channel.
  if (v('halationAmount') > 0) {
    const sigma = Math.max(2, ((v('halationRadius') / 1000) * shortest) / 24)
    const kept = v('halationColour')
    const weights = [1, 0.05 + 0.95 * kept, 0.01 + 0.99 * kept]
    shaped = shaped.map((plane, c) => {
      const light = [r, g, b][c], spread = grid(light, width, height, sigma)
      return plane.map((value, i) => value + v('halationAmount') * weights[c] * (spread(...index(i)) - light[i]))
    })
  }
  const out = new Float64Array(4 * n)
  const lighting = masks && masks.fields.slice(0, masks.fields.indexOf('swatchBlue') + 1).some(uses)
  for (let i = 0; i < n; i++) {
    let pixel = [0, 1, 2].map((c) => shaped[c][i])
    if (lighting && masks.weights.some((plane) => plane[i] > 0))
      pixel = localStage(pixel, (field) => local(field, i), masks.exposureGain)
    for (let c = 0; c < 3; c++) out[4 * i + c] = pixel[c]
    out[4 * i + 3] = rgba[4 * i + 3]
  }
  return out
}
