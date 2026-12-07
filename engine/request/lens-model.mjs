// Immich fork: lens corrections as one radial model and the table the geometry stage reads
// (README.md, "Version 4: geometry"). Every kind of lens data (a raw's built-in tag or DNG warp, an
// Adobe lens profile, a Lensfun lens) becomes a `RadialModel`; `lensTable` samples it, with
// Lightroom's three scales and the manual distortion, into the numbers both hosts hand the stage.
// Plain JavaScript, run by both hosts (the browser, and immich-render's Node), so both get the
// same doubles.

/**
 * A RadialModel, in the original's own pixels and orientation (as the camera stored it):
 *   width, height   the image the model is defined on, pixels
 *   centre          [x, y], the optical centre, pixels
 *   source(c, r)    for channel c (0 red, 1 green, 2 blue), the distance from the centre, in the
 *                   original (distorted) image, of the light that belongs at distance r in the
 *                   corrected image; pixels both
 *   attenuation(r)  the original's light at distance r (in the original) over the light the scene
 *                   had there: 1 for no vignetting, under 1 where the lens darkened it
 *   distortion, chromaticAberration, vignetting   booleans: which corrections the data carries
 */

/** Samples a table holds, over corrected radius from 0 to the farthest corner. */
export const LENS_SAMPLES = 257

const lerp = (a, b, t) => a + (b - a) * t

/**
 * The geometry stage's lens numbers for a model (or null for none), with the request's `lens`
 * settings: the centre and the farthest corner's distance (original pixels), and per sample i (at
 * corrected radius i/(LENS_SAMPLES−1) of that distance) the source radius over the corrected one
 * for red, green and blue, and the gain that undoes the vignetting there. The scales are Lightroom's:
 * distortion and CA as a share of the correction (100 the data's, 0 none, 200 twice), vignetting as
 * a share in stops. Manual distortion bends the green radius by up to a tenth at the corner.
 */
export function lensTable(model, lens) {
  if (!model) return null
  const { width, height } = model
  const [cx, cy] = model.centre
  const reach = Math.max(Math.hypot(cx, cy), Math.hypot(width - cx, cy), Math.hypot(cx, height - cy), Math.hypot(width - cx, height - cy))
  const d = lens.distortionScale / 100, ca = lens.chromaticAberrationScale / 100, v = lens.vignettingScale / 100
  const manual = lens.manualDistortion / 100
  const ratios = [], gains = []
  for (let i = 0; i < LENS_SAMPLES; i++) {
    const u = i / (LENS_SAMPLES - 1), r = u * reach
    const own = [0, 1, 2].map((c) => (r > 0 ? model.source(c, r) / r : model.source(c, 1e-6 * reach) / (1e-6 * reach)))
    const green = model.distortion ? lerp(1, own[1], d) : 1
    // + manual distortion corrects barrel: the source radius shrinks toward the corners.
    const bent = green * (1 - 0.1 * manual * u * u)
    const channel = (c) => (model.chromaticAberration ? bent * lerp(1, own[c] / own[1], ca) : bent)
    ratios.push(channel(0), bent, channel(2))
    const attenuation = model.vignetting ? model.attenuation(r * own[1]) : 1
    gains.push(attenuation > 0 ? attenuation ** -v : 1)
  }
  return { centre: [cx, cy], reach, ratios, gains }
}

/** The DNG WarpRectilinear (DNG 1.7.1, 7.x) of one plane as a source function, and the model of all. */
export function dngWarpModel({ width, height, centre, planes }) {
  // Normalised so the farthest corner from the centre is at 1; source = centre + offset × (kr0 + kr1 r² + kr2 r⁴ + kr3 r⁶).
  const [cx, cy] = [centre[0] * width, centre[1] * height]
  const reach = Math.max(Math.hypot(cx, cy), Math.hypot(width - cx, cy), Math.hypot(cx, height - cy), Math.hypot(width - cx, height - cy))
  const plane = (c) => planes[Math.min(c, planes.length - 1)]
  return {
    width,
    height,
    centre: [cx, cy],
    source: (c, r) => {
      const [k0, k1, k2, k3] = plane(c), n = r / reach
      return r * (k0 + k1 * n * n + k2 * n ** 4 + k3 * n ** 6)
    },
    attenuation: () => 1,
    distortion: true,
    chromaticAberration: planes.length > 1,
    vignetting: false,
  }
}

/**
 * A Panasonic RW2's tag 0x0119 (16 little-endian int16 words), by ExifTool's formula
 * `Ru = scale·(Rd + a·Rd³ + b·Rd⁵ + c·Rd⁷)`, `scale = 1/(1 + p5/32768)`, `a = p8`, `b = p4`,
 * `c = p11` (each over 32768), the radius in units of the half-diagonal times (1 − p2): that unit
 * is ours (ExifTool's formula names no unit); it matches the warp Lightroom wrote for a GH5 frame
 * to 0.03 px (lens-model.test.mjs). Null when the tag says correction is off.
 */
/** Whether a RW2's distortion words switch a correction on: a lens that reports none clears these bits. */
export const rw2CorrectsDistortion = (words) => (words[7] & 0xf) !== 0

export function rw2DistortionModel({ width, height, words }) {
  const w = (i) => words[i] / 32768
  if (!rw2CorrectsDistortion(words)) return null
  const a = w(8), b = w(4), c = w(11), scale = 1 / (1 + w(5))
  const unit = Math.hypot(width / 2, height / 2) * (1 - w(2))
  const forward = (rd) => scale * (rd + a * rd ** 3 + b * rd ** 5 + c * rd ** 7)
  const slope = (rd) => scale * (1 + 3 * a * rd ** 2 + 5 * b * rd ** 4 + 7 * c * rd ** 6)
  return {
    width,
    height,
    centre: [width / 2, height / 2],
    source: (_, r) => {
      // The corrected radius Ru is given: solve forward(Rd) = Ru for the original's Rd.
      const target = r / unit
      let rd = target
      for (let i = 0; i < 30; i++) rd -= (forward(rd) - target) / slope(rd)
      return rd * unit
    },
    attenuation: () => 1,
    distortion: true,
    chromaticAberration: false,
    vignetting: false,
  }
}
