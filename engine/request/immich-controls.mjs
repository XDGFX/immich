// Immich fork: what our own stages are handed for a parsed engine request (README.md beside this
// file). Two parts:
//   - `kernelSlots`: the FOTUFILM_CONFIG_IMMICH slots from 14 on, read by the per-pixel stages in
//     Fotufilm's kernels (fotufilm/Sources/FotufilmHalide/Immich/Stages.h). Curves arrive as
//     tables and calibration as a matrix, computed here once, so both hosts round the same doubles.
//   - `detailParameters`: the scene pass's parameters (Immich/Detail.h), or null when it has
//     nothing to do and is not run at all.
// Every value is the identity at its default: an all-zero slot block, and no scene pass.

/** Lightroom's eight colour bands and their hue centres in degrees (HSV hue). */
export const BANDS = ['red', 'orange', 'yellow', 'green', 'aqua', 'blue', 'purple', 'magenta']
export const BAND_CENTRES = [0, 30, 60, 120, 180, 240, 270, 300]

/** Samples a curve table holds over encoded values 0–1. */
export const CURVE_SAMPLES = 257

/** Where each stage's slots sit in the IMMICH block. Stages.h has the same numbers. */
export const SLOTS = (() => {
  let next = 14
  const take = (count) => {
    const at = next
    next += count
    return at
  }
  const slots = {
    curveOn: take(1),
    curve: take(3 * CURVE_SAMPLES),
    hslOn: take(1),
    hsl: take(3 * BANDS.length), // per band: hue shift (degrees), saturation and luminance (−1 to 1)
    mixOn: take(1),
    mix: take(BANDS.length), // −1 to 1
    toningOn: take(1),
    toning: take(7), // shadow colour (3), highlight colour (3), balance (−1 to 1)
    calibrationOn: take(1),
    calibration: take(10), // the 3×3 matrix by rows, then the shadow tint (−1 to 1)
    vignetteOn: take(1),
    vignette: take(6), // amount, midpoint, roundness, feather, highlights (each over 100), style (1–3)
  }
  slots.count = next
  return slots
})()

const STYLES = { 'highlight-priority': 1, 'colour-priority': 2, 'paint-overlay': 3 }

// Display P3 and Rec. 2020 luminance weights, as the stages use them.
export const P3_LUMA = [0.2289746, 0.6917385, 0.0792869]
const REC2020_LUMA = [0.2627, 0.678, 0.0593]

const srgbDecode = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
const smoothstep = (t) => {
  const s = Math.min(1, Math.max(0, t))
  return s * s * (3 - 2 * s)
}

/** A natural cubic spline through Lightroom points (0–255), as a function of 0–1, held past the ends. */
export function pointCurve(points) {
  const xs = points.map(([x]) => x / 255), ys = points.map(([, y]) => y / 255)
  const n = xs.length
  if (n === 2 || points.every(([x, y]) => x === y)) {
    // Straight segments need no solve (and the default must be exactly the identity).
    return (v) => (v <= xs[0] ? ys[0] : v >= xs[n - 1] ? ys[n - 1]
      : ys[0] + ((v - xs[0]) / (xs[n - 1] - xs[0])) * (ys[n - 1] - ys[0]))
  }
  // Second derivatives, zero at both ends (tridiagonal solve).
  const h = xs.slice(1).map((x, i) => x - xs[i])
  const m = new Array(n).fill(0), c = new Array(n).fill(0), d = new Array(n).fill(0)
  for (let i = 1; i < n - 1; i++) {
    const a = h[i - 1], b = 2 * (h[i - 1] + h[i]), cc = h[i]
    const r = 6 * ((ys[i + 1] - ys[i]) / h[i] - (ys[i] - ys[i - 1]) / h[i - 1])
    const den = b - a * c[i - 1]
    c[i] = cc / den
    d[i] = (r - a * d[i - 1]) / den
  }
  for (let i = n - 2; i >= 1; i--) m[i] = d[i] - c[i] * m[i + 1]
  return (v) => {
    if (v <= xs[0]) return ys[0]
    if (v >= xs[n - 1]) return ys[n - 1]
    let i = 0
    while (v > xs[i + 1]) i++
    const t = v - xs[i], u = xs[i + 1] - v
    return (m[i] * u ** 3 + m[i + 1] * t ** 3) / (6 * h[i])
      + (ys[i] / h[i] - (m[i] * h[i]) / 6) * u + (ys[i + 1] / h[i] - (m[i + 1] * h[i]) / 6) * t
  }
}

/**
 * Lightroom's parametric curve as a function of 0–1: each region (shadows, darks, lights,
 * highlights, between 0, the three splits and 1) moved up or down by a smooth bump centred on it
 * and reaching to the splits either side, then held monotone. Our own shape: Adobe's is unpublished.
 */
export function parametricCurve({ shadows, darks, lights, highlights, shadowSplit, midtoneSplit, highlightSplit }) {
  const amounts = [shadows, darks, lights, highlights]
  if (amounts.every((a) => a === 0)) return (v) => v
  const p = [0, shadowSplit / 100, midtoneSplit / 100, highlightSplit / 100, 1]
  const bumps = amounts.map((amount, k) => {
    const start = p[Math.max(0, k - 1)], end = p[Math.min(4, k + 2)]
    const centre = (p[k] + p[k + 1]) / 2
    const reach = Math.min(centre - start, end - centre)
    return (v) => {
      if (v <= start || v >= end) return 0
      const rise = v < centre ? smoothstep((v - start) / (centre - start)) : smoothstep((end - v) / (end - centre))
      return (amount / 100) * 0.5 * reach * rise
    }
  })
  return (v) => v + bumps.reduce((sum, bump) => sum + bump(v), 0)
}

/** The three channel tables (red, green, blue) of `curve`, CURVE_SAMPLES each, over encoded 0–1. */
export function curveTables(curve) {
  // The parametric curve is held monotone (its shape is ours); the point curves are Lightroom's as
  // drawn, falling ones included (an inversion is [[0, 255], [255, 0]]), only kept within 0–1.
  let floor = 0
  const parametric = Array.from({ length: CURVE_SAMPLES }, (_, i) =>
    (floor = Math.max(floor, Math.min(1, Math.max(0, parametricCurve(curve.parametric)(i / (CURVE_SAMPLES - 1)))))))
  const rgb = pointCurve(curve.point.rgb)
  return ['red', 'green', 'blue'].map((channel) => {
    const own = pointCurve(curve.point[channel])
    return parametric.map((v) => Math.min(1, Math.max(0, own(Math.min(1, Math.max(0, rgb(v)))))))
  })
}

const isDefault = (group, defaults) => JSON.stringify(group) === JSON.stringify(defaults)

/** HSV hue (degrees) at full saturation and value, as linear Display P3 normalised to luminance 1. */
export function toningColour(hue) {
  const h = (((hue % 360) + 360) % 360) / 60
  const x = 1 - Math.abs((h % 2) - 1)
  const [r, g, b] = h < 1 ? [1, x, 0] : h < 2 ? [x, 1, 0] : h < 3 ? [0, 1, x] : h < 4 ? [0, x, 1] : h < 5 ? [x, 0, 1] : [1, 0, x]
  const linear = [r, g, b].map(srgbDecode)
  const y = linear.reduce((sum, v, i) => sum + v * P3_LUMA[i], 0)
  return linear.map((v) => v / y)
}

/**
 * Lightroom's calibration as a 3×3 matrix on linear Rec. 2020: each primary turned about the
 * neutral axis (hue, ±15° at ±100, positive from red toward green, green toward blue, blue toward
 * red) and its chroma scaled (saturation, ±50% at ±100), its luminance kept, then the columns
 * rescaled so white stays white.
 */
export function calibrationMatrix({ redHue, redSaturation, greenHue, greenSaturation, blueHue, blueSaturation }) {
  const settings = [[redHue, redSaturation], [greenHue, greenSaturation], [blueHue, blueSaturation]]
  const k = 1 / Math.sqrt(3)
  const columns = settings.map(([hue, saturation], index) => {
    const p = [0, 0, 0]
    p[index] = 1
    const y = REC2020_LUMA[index]
    // The primary's chroma off the neutral axis (perpendicular to it), turned about the axis
    // (Rodrigues, axis (1,1,1)/√3) and scaled, then its luminance restored.
    const chroma = p.map((v) => v - 1 / 3)
    const angle = (hue / 100) * (Math.PI / 12)
    const cos = Math.cos(angle), sin = Math.sin(angle)
    const cross = [k * (chroma[2] - chroma[1]), k * (chroma[0] - chroma[2]), k * (chroma[1] - chroma[0])]
    const turned = chroma.map((v, i) => v * cos + cross[i] * sin)
    const scaled = turned.map((v) => v * (1 + (0.5 * saturation) / 100))
    const moved = scaled.map((v) => v + 1 / 3)
    const ym = moved.reduce((sum, v, i) => sum + v * REC2020_LUMA[i], 0)
    return moved.map((v) => (v * y) / ym)
  })
  // White kept: scale each column by the solution of M·s = (1, 1, 1).
  const m = [0, 1, 2].map((r) => columns.map((column) => column[r]))
  const s = solve3(m, [1, 1, 1])
  return [0, 1, 2].flatMap((r) => [0, 1, 2].map((c) => m[r][c] * s[c]))
}

function solve3(m, v) {
  const det = (a) => a[0][0] * (a[1][1] * a[2][2] - a[1][2] * a[2][1])
    - a[0][1] * (a[1][0] * a[2][2] - a[1][2] * a[2][0]) + a[0][2] * (a[1][0] * a[2][1] - a[1][1] * a[2][0])
  const d = det(m)
  return [0, 1, 2].map((c) => det(m.map((row, r) => row.map((value, i) => (i === c ? v[r] : value)))) / d)
}

/** The IMMICH slots from 14 on (`SLOTS.count − 14` numbers) for a parsed request, its groups' switches applied. */
export function kernelSlots(parsed, defaults) {
  const on = (group) => (parsed[group].enabled ? parsed[group] : defaults[group])
  const slots = new Array(SLOTS.count - 14).fill(0)
  const set = (at, values) => values.forEach((v, i) => (slots[at - 14 + i] = v))

  const curve = on('curve')
  if (!isDefault({ ...curve, enabled: true }, { ...defaults.curve, enabled: true })) {
    set(SLOTS.curveOn, [1])
    curveTables(curve).forEach((table, c) => set(SLOTS.curve + c * CURVE_SAMPLES, table))
  }
  const hsl = on('hsl')
  // Black and white leaves HSL out, as Lightroom does behind its B&W Mix.
  if (!parsed.blackAndWhite.enabled && BANDS.some((b) => hsl.hue[b] || hsl.saturation[b] || hsl.luminance[b])) {
    set(SLOTS.hslOn, [1])
    BANDS.forEach((b, k) =>
      set(SLOTS.hsl + 3 * k, [(hsl.hue[b] / 100) * 30, hsl.saturation[b] / 100, hsl.luminance[b] / 100]))
  }
  const mix = parsed.blackAndWhite
  if (mix.enabled) {
    set(SLOTS.mixOn, [1])
    set(SLOTS.mix, BANDS.map((b) => mix[b] / 100))
  }
  const toning = on('splitToning')
  if (toning.shadowSaturation || toning.highlightSaturation) {
    set(SLOTS.toningOn, [1])
    const colour = (hue, saturation) => toningColour(hue).map((v) => 1 + (saturation / 100) * (v - 1))
    set(SLOTS.toning, [...colour(toning.shadowHue, toning.shadowSaturation),
      ...colour(toning.highlightHue, toning.highlightSaturation), toning.balance / 100])
  }
  const calibration = on('calibration')
  if (Object.entries(calibration).some(([key, value]) => key !== 'enabled' && value !== 0)) {
    set(SLOTS.calibrationOn, [1])
    set(SLOTS.calibration, [...calibrationMatrix(calibration), calibration.shadowTint / 100])
  }
  const vignette = on('vignette')
  if (vignette.amount) {
    set(SLOTS.vignetteOn, [1])
    set(SLOTS.vignette, [vignette.amount / 100, vignette.midpoint / 100, vignette.roundness / 100,
      vignette.feather / 100, vignette.highlights / 100, STYLES[vignette.style]])
  }
  return slots
}

/** The scene pass's values in the order it reads them (Immich/DetailPlan.h DetailField). */
export const DETAIL_FIELDS = [
  'noiseLuminance', 'noiseLuminanceDetail', 'noiseLuminanceContrast', 'noiseColour', 'noiseColourDetail',
  'noiseColourSmoothness', 'texture', 'clarity', 'dehaze', 'sharpenAmount', 'sharpenRadius', 'sharpenDetail',
  'sharpenMasking', 'halationAmount', 'halationRadius', 'halationColour',
]

/**
 * The scene pass's values (Immich/Detail.h), in DETAIL_FIELDS order: Lightroom's numbers over 100
 * except the sharpening radius (original pixels), the halation radius (micrometres on a 35 mm
 * frame) and its colour (0–1); or null when every one leaves the scene as it is, unless `always`
 * (the masks need the pass).
 */
export function detailParameters(parsed, defaults, always = false) {
  const on = (group) => (parsed[group].enabled ? parsed[group] : defaults[group])
  const light = on('light'), sharpening = on('sharpening'), noise = on('noiseReduction')
  const halation = on('effects').halation
  const values = {
    noiseLuminance: noise.luminance / 100,
    noiseLuminanceDetail: noise.luminanceDetail / 100,
    noiseLuminanceContrast: noise.luminanceContrast / 100,
    noiseColour: noise.colour / 100,
    noiseColourDetail: noise.colourDetail / 100,
    noiseColourSmoothness: noise.colourSmoothness / 100,
    texture: light.texture / 100,
    clarity: light.clarity / 100,
    dehaze: light.dehaze / 100,
    sharpenAmount: sharpening.amount / 100,
    sharpenRadius: sharpening.radius,
    sharpenDetail: sharpening.detail / 100,
    sharpenMasking: sharpening.masking / 100,
    halationAmount: halation.amount / 100,
    halationRadius: halation.radius,
    halationColour: halation.colour,
  }
  const active = values.noiseLuminance || values.noiseColour || values.texture || values.clarity
    || values.dehaze || values.sharpenAmount || values.halationAmount
  return active || always ? DETAIL_FIELDS.map((field) => values[field]) : null
}
