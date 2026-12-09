// Immich fork: a parsed request's `masks` (README.md, "Version 5: masks") as the scene pass takes
// them: one array of doubles, read by Immich/Masks.h. Both hosts render through it.
import { whiteBalanceGains } from '../fotufilm/web/src/color-controls.js'
import { cropFrame, frameToTurned } from './geometry.mjs'

/** The local stage's fields, in Immich/Masks.h LocalField order: what a mask applies at weight 1. */
export const LOCAL_FIELDS = [
  'exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks',
  'whiteBalanceRed', 'whiteBalanceGreen', 'whiteBalanceBlue', 'saturation', 'hue',
  'swatchRed', 'swatchGreen', 'swatchBlue',
  'texture', 'clarity', 'dehaze', 'sharpness', 'noise',
]

// The fields keyed by the light as exposed (Immich/Detail.h's metered), as LOCAL_FIELDS indices.
const TONE_FIELDS = ['contrast', 'highlights', 'shadows', 'whites', 'blacks'].map((field) => LOCAL_FIELDS.indexOf(field))

/** The blob's layout version; Immich/Masks.h refuses any other. */
export const MASK_BLOB_FORMAT = 1
const KINDS = { brush: 0, linear: 1, radial: 2 }
const OPS = { add: 0, subtract: 1, intersect: 2 }
// Rec. 2020 luminance, as the scene pass weighs it.
const LUMA = [0.2627, 0.678, 0.0593]

/** HSV hue `degrees` at full saturation and value, scaled to luminance 1. */
function hueColour(degrees) {
  const h = (((degrees % 360) + 360) % 360) / 60
  const x = 1 - Math.abs((h % 2) - 1)
  const rgb = [[1, x, 0], [x, 1, 0], [0, 1, x], [0, x, 1], [x, 0, 1], [1, 0, x]][Math.floor(h) % 6]
  const luma = rgb.reduce((sum, v, i) => sum + v * LUMA[i], 0)
  return rgb.map((v) => v / luma)
}

/** A mask's adjustments in the local stage's units, LOCAL_FIELDS order. */
export function localValues(adjustments) {
  const a = adjustments
  // Local temperature: ±100 moves the declared white ±60 mired from 6504 K.
  const kelvin = 1e6 / (1e6 / 6504 - 0.6 * a.temp)
  const gains = a.temp || a.tint ? whiteBalanceGains(kelvin, a.tint).map(Math.log2) : [0, 0, 0]
  const swatch = a.colourSat ? hueColour(a.colourHue).map((t) => ((t - 1) * a.colourSat) / 200) : [0, 0, 0]
  return [
    a.exposure, a.contrast / 100, a.highlights / 100, a.shadows / 100, a.whites / 100, a.blacks / 100,
    ...gains, a.saturation / 100, a.hue, ...swatch,
    a.texture / 100, a.clarity / 100, a.dehaze / 100, a.sharpness / 100, a.noise / 100,
  ]
}

/**
 * Where a frame point lies in the turned photograph, as an affine of fractions: [x0, xs, xt, y0, ys,
 * yt] with x = x0 + xs·s + xt·t. With the crop off (or doing nothing) the frame is the photograph,
 * unturned, and only the turns and mirror apply.
 */
function frameAffine(crop, photograph) {
  const cropping = crop.enabled && (crop.quarterTurns || crop.mirror || crop.angle || crop.left || crop.top || crop.right !== 1 || crop.bottom !== 1)
  let at
  if (cropping) {
    const { width: W, height: H } = photograph
    const [tw, th] = crop.quarterTurns % 2 ? [H, W] : [W, H]
    const frame = cropFrame(crop, tw, th)
    at = (s, t) => {
      const [x, y] = frameToTurned(frame, s, t)
      return [x / tw, y / th]
    }
  } else {
    at = (s, t) => {
      let [x, y] = [s, t]
      for (let turn = 0; turn < crop.quarterTurns; turn++) [x, y] = [1 - y, x]
      return [crop.mirror ? 1 - x : x, y]
    }
  }
  const [o0, o1] = at(0, 0), [s0, s1] = at(1, 0), [t0, t1] = at(0, 1)
  return { cropping, affine: [o0, s0 - o0, t0 - o0, o1, s1 - o1, t1 - o1] }
}

/**
 * The masks as Immich/Masks.h reads them (an array of numbers, kept as doubles, so it survives JSON
 * to the Linux host), or null when none changes a pixel. `context.photograph` is
 * the photograph's full size (after its orientation), needed only for a crop that changes the frame.
 * Masks that select nothing or apply nothing are left out.
 *
 * Layout: format, mask count, the frame affine (6), the turned photograph's width and height in
 * full-size frame widths (0, 0: the frame is the photograph itself), then 1 if that photograph is
 * turned an odd number of quarter turns from the frame, the global exposure gain, LOCAL_FIELDS'
 * count; then each mask: its values, its component count, and each
 * component: kind, op (as sent: Masks.h makes the first add), invert, then a linear's a and b; a radial's centre,
 * rx, ry, cos and sin of its angle, feather; a brush's stroke count and each stroke's size, feather,
 * flow, density, erase, point count and points.
 */
export function maskBlob(parsed, defaults, context = {}) {
  const masks = parsed.masks
    .map((mask) => ({ comps: mask.comps, values: localValues(mask.adjustments) }))
    .filter((mask) => mask.comps.length > 0 && mask.values.some((v) => v !== 0))
  if (masks.length === 0) return null
  const crop = parsed.crop
  const { cropping, affine } = frameAffine(crop, context.photograph)
  let size = [0, 0]
  if (cropping) {
    if (!context.photograph) throw new Error("masks with a crop need the photograph's size, which the host gives")
    const { width: W, height: H } = context.photograph
    const [tw, th] = crop.quarterTurns % 2 ? [H, W] : [W, H]
    const frame = cropFrame(crop, tw, th)
    size = [tw / frame.width, th / frame.width]
  }
  const light = parsed.light.enabled ? parsed.light : defaults.light
  const turned = cropping ? 0 : crop.quarterTurns % 2
  // Only a mask's tone keys by the light as exposed (Immich/Detail.h); without one the gain changes
  // nothing, and leaving it at 1 keeps an exposure change from rerunning the scene pass.
  const toned = masks.some((mask) => TONE_FIELDS.some((field) => mask.values[field] !== 0))
  const out = [MASK_BLOB_FORMAT, masks.length, ...affine, ...size, turned, toned ? 2 ** light.exposure : 1, LOCAL_FIELDS.length]
  for (const mask of masks) {
    out.push(...mask.values, mask.comps.length)
    mask.comps.forEach((comp, index) => {
      out.push(KINDS[comp.kind], OPS[comp.op], comp.invert ? 1 : 0)
      if (comp.kind === 'linear') out.push(comp.a.x, comp.a.y, comp.b.x, comp.b.y)
      else if (comp.kind === 'radial') {
        const angle = (comp.angle * Math.PI) / 180
        out.push(comp.c.x, comp.c.y, comp.rx, comp.ry, Math.cos(angle), Math.sin(angle), comp.feather)
      } else {
        out.push(comp.strokes.length)
        for (const stroke of comp.strokes) {
          out.push(stroke.size, stroke.feather, stroke.flow, stroke.density, stroke.erase ? 1 : 0, stroke.pts.length)
          for (const point of stroke.pts) out.push(point.x, point.y)
        }
      }
    })
  }
  return out
}
