// Immich fork: an Adobe lens profile's numbers as a RadialModel (lens-model.mjs), and the blob
// that carries those numbers from immich-render to the browser (README.md, "GET /lens-profile").
// The equations are the Adobe Camera Model's (Adobe, March 2010), as RawTherapee's lcp.cc reads
// them: normalised coordinates are pixels over the focal length, the focal length a fraction of
// the image's longer side and the centre fractions of its width and height. Plain JavaScript with
// no Node API, so both hosts import it; the .lcp parser and the profiles folder are Node's
// (engine/render/lens-profiles.mjs).

/** A lens profile, or a blob of one, that cannot be used. */
export class LensProfileError extends Error {
  constructor(message) {
    super(message)
    this.name = 'LensProfileError'
  }
}

export const LENS_BLOB_FORMAT = 'immich-lens-profile'
export const LENS_BLOB_VERSION = 1

export const LENS_LIMITS = Object.freeze({
  blobBytes: 8 << 20,
  entries: 20_000,
  coefficient: 1e18,
  focalLengthMm: 1e5,
  fNumber: 1e3,
  distance: 1e40,
  normalisedFocalLength: 1e3,
})

/** A full frame's diagonal, mm: SensorFormatFactor is the crop factor by diagonal. */
export const FULL_FRAME_DIAGONAL = Math.hypot(36, 24)

/** The f-number of an APEX aperture value, as `.lcp` files record ApertureValue. */
export const apexToFNumber = (av) => 2 ** (av / 2)

const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v)

function number(value, what, { min = -Infinity, max = Infinity, nullable = false } = {}) {
  if (value === null || value === undefined) {
    if (nullable) return null
    throw new LensProfileError(`${what} is missing`)
  }
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max)
    throw new LensProfileError(`${what} is not a number from ${min} to ${max}`)
  return value
}

function numbers(value, what, count, limits) {
  if (!Array.isArray(value) || value.length !== count) throw new LensProfileError(`${what} is not ${count} numbers`)
  return value.map((v, i) => number(v, `${what}[${i}]`, limits))
}

/** One geometric model: { focalLengthX, focalLengthY (null when the file has none), centre, radial, scale? }. */
function checkModel(model, what, { scale = false, params = 'radial' } = {}) {
  if (!isObject(model)) throw new LensProfileError(`${what} is not a model`)
  const f = { min: 1e-6, max: LENS_LIMITS.normalisedFocalLength, nullable: true }
  const out = {
    focalLengthX: number(model.focalLengthX, `${what}.focalLengthX`, f),
    focalLengthY: number(model.focalLengthY, `${what}.focalLengthY`, f),
    centre: numbers(model.centre, `${what}.centre`, 2, { min: -1, max: 2 }),
    [params]: numbers(model[params], `${what}.${params}`, 3, { min: -LENS_LIMITS.coefficient, max: LENS_LIMITS.coefficient }),
  }
  if (scale) out.scale = number(model.scale, `${what}.scale`, { min: 0.5, max: 2 })
  return out
}

function checkEntry(entry, i) {
  const what = `entries[${i}]`
  if (!isObject(entry)) throw new LensProfileError(`${what} is not an entry`)
  const out = {
    focalLength: number(entry.focalLength, `${what}.focalLength`, { min: 1e-3, max: LENS_LIMITS.focalLengthMm, nullable: true }),
    aperture: number(entry.aperture, `${what}.aperture`, { min: 0.1, max: LENS_LIMITS.fNumber, nullable: true }),
    distance: number(entry.distance, `${what}.distance`, { min: 0, max: LENS_LIMITS.distance, nullable: true }),
    sensorFormatFactor: number(entry.sensorFormatFactor, `${what}.sensorFormatFactor`, { min: 1e-3, max: 1e3, nullable: true }),
    perspective: checkModel(entry.perspective, `${what}.perspective`),
  }
  if (entry.chromaticGreen != null) out.chromaticGreen = checkModel(entry.chromaticGreen, `${what}.chromaticGreen`)
  if (entry.chromaticRedGreen != null) out.chromaticRedGreen = checkModel(entry.chromaticRedGreen, `${what}.chromaticRedGreen`, { scale: true })
  if (entry.chromaticBlueGreen != null) out.chromaticBlueGreen = checkModel(entry.chromaticBlueGreen, `${what}.chromaticBlueGreen`, { scale: true })
  if (entry.vignette != null) out.vignette = checkModel(entry.vignette, `${what}.vignette`, { params: 'params' })
  return out
}

/** The numbers of a parsed profile (or of a blob already read), checked; names and text left out. */
export function lensProfileNumbers(profile) {
  if (!isObject(profile) || !Array.isArray(profile.entries)) throw new LensProfileError('no entries')
  if (profile.entries.length === 0) throw new LensProfileError('no calibrations')
  if (profile.entries.length > LENS_LIMITS.entries) throw new LensProfileError('too many calibrations')
  return { entries: profile.entries.map(checkEntry) }
}

/**
 * The blob `GET /lens-profile` serves for a parsed `.lcp`: UTF-8 JSON
 * `{ format: "immich-lens-profile", version: 1, entries }`, each entry the numbers of one
 * calibration (lensProfileNumbers), and nothing else of Adobe's file.
 */
export function lensProfileBlob(profile) {
  const { entries } = lensProfileNumbers(profile)
  return new TextEncoder().encode(JSON.stringify({ format: LENS_BLOB_FORMAT, version: LENS_BLOB_VERSION, entries }))
}

/** A blob's numbers (bytes or text), checked as when it was written. Throws LensProfileError. */
export function readLensProfileBlob(blob) {
  const length = typeof blob === 'string' ? blob.length : blob?.byteLength
  if (!(length > 0)) throw new LensProfileError('an empty lens profile blob')
  if (length > LENS_LIMITS.blobBytes) throw new LensProfileError('lens profile blob too large')
  let parsed
  try {
    parsed = JSON.parse(typeof blob === 'string' ? blob : new TextDecoder('utf-8', { fatal: true }).decode(blob))
  } catch {
    throw new LensProfileError('lens profile blob is not JSON (cut short?)')
  }
  if (!isObject(parsed) || parsed.format !== LENS_BLOB_FORMAT) throw new LensProfileError('not a lens profile blob')
  if (parsed.version !== LENS_BLOB_VERSION) throw new LensProfileError(`lens profile blob version ${parsed.version} is not ${LENS_BLOB_VERSION}`)
  return lensProfileNumbers(parsed)
}

// Interpolation. Each level brackets the photograph's value between the two nearest calibrated
// values and weighs them linearly in the quantity given; outside the calibrated range the nearest
// is used alone.
const LEVELS = [
  // Focal length, linear in millimetres. No focal length recorded: the shortest calibrated.
  { key: 'focalLength', position: (v) => v, missing: (values) => Math.min(...values) },
  // Aperture, linear in stops. None recorded: the widest calibrated (the most vignetting).
  { key: 'aperture', position: (v) => Math.log2(v), missing: (values) => Math.min(...values) },
  // Focus distance, linear in dioptres (1/distance), a calibration without one at infinity. None
  // recorded: the farthest calibrated.
  { key: 'distance', position: (v) => (v === null || v === 0 ? 0 : 1 / v), missing: (values) => values.reduce((a, b) => (1 / a <= 1 / b ? a : b)), nullIs: Infinity },
]

/** The calibrations and their weights for a photograph's focal length, aperture and distance. */
export function calibrationWeights(entries, target) {
  let leaves = [{ entries, weight: 1 }]
  for (const level of LEVELS) {
    const next = []
    for (const { entries: group, weight } of leaves) {
      const valueOf = (e) => e[level.key] ?? level.nullIs ?? null
      const known = group.filter((e) => valueOf(e) !== null)
      if (!known.length) {
        next.push({ entries: group, weight })
        continue
      }
      const values = [...new Set(known.map(valueOf))].sort((a, b) => level.position(a) - level.position(b))
      const at = level.position(target[level.key] ?? level.missing(values))
      const above = values.findIndex((v) => level.position(v) >= at)
      const hi = above === -1 ? values[values.length - 1] : values[above]
      const lo = above <= 0 || level.position(hi) === at ? hi : values[above - 1]
      const t = lo === hi ? 0 : (at - level.position(lo)) / (level.position(hi) - level.position(lo))
      next.push({ entries: known.filter((e) => valueOf(e) === lo), weight: weight * (1 - t) })
      if (hi !== lo) next.push({ entries: known.filter((e) => valueOf(e) === hi), weight: weight * t })
    }
    leaves = next.filter((leaf) => leaf.weight > 0)
  }
  // Calibrations recorded twice at the same settings share their weight.
  return leaves.flatMap(({ entries: group, weight }) => group.map((entry) => ({ entry, weight: weight / group.length })))
}

/**
 * The model's focal length and centre in pixels. A model without FocalLengthX takes its
 * calibration's PerspectiveModel's; without that either, the focal length comes from the
 * calibration's FocalLength and SensorFormatFactor (1, full frame, when it has none), over the
 * longer side of a sensor of this image's shape. A radial model has one focal length: the geometric
 * mean of x's and y's, which Adobe's profiles record equal.
 */
function pixels(model, entry, width, height) {
  const longer = Math.max(width, height)
  const own = model.focalLengthX === null ? entry.perspective : model
  let fx = own.focalLengthX, fy = own.focalLengthY ?? fx
  if (fx === null) {
    if (entry.focalLength === null) throw new LensProfileError('a calibration with neither FocalLengthX nor FocalLength')
    const longerMm = ((FULL_FRAME_DIAGONAL / (entry.sensorFormatFactor ?? 1)) * longer) / Math.hypot(width, height)
    fx = fy = entry.focalLength / longerMm
  }
  return { f: Math.sqrt(fx * fy) * longer, centre: [model.centre[0] * width, model.centre[1] * height] }
}

const poly = ([a, b, c], n2) => 1 + n2 * (a + n2 * (b + n2 * c))

/** source/r of one rectilinear model at corrected radius r, pixels. */
function radialRatio(model, entry, width, height) {
  const { f } = pixels(model, entry, width, height)
  return (r) => poly(model.radial, (r / f) ** 2)
}

/**
 * An Adobe profile's numbers (readLensProfileBlob, or lensProfileNumbers of a parsed `.lcp`) at a
 * photograph's focal length (mm), aperture (f-number) and focus distance (metres; null for none)
 * as a RadialModel on the original's `width` × `height`. Each correction is interpolated among the
 * calibrations that carry it (calibrationWeights), by blending the calibrations' functions with
 * those weights, in pixels; the centre is the distortion calibrations' blended centre.
 *
 * Distortion (PerspectiveModel) maps a corrected point x, in focal lengths from the centre, to the
 * original's x·(1 + k1 r² + k2 r⁴ + k3 r⁶). Its tangential terms (TangentialDistortParam1-2) move
 * points off the radius, which a radial model cannot carry: they are left out. Red and blue are
 * ScaleFactor·(1 + k1 r² + k2 r⁴ + k3 r⁶) times green's own distorted radius
 * (ChromaticGreenModel's, or the PerspectiveModel's without one), in their own focal lengths; the
 * model keeps that ratio to green on top of the PerspectiveModel's green. Vignetting
 * (VignetteModel) is the original's light over the scene's, 1 + α1 r² + α2 r⁴ + α3 r⁶, r measured in
 * the original.
 */
export function adobeModel(profile, { width, height, focalLength = null, aperture = null, distance = null }) {
  if (!(width > 0 && height > 0)) throw new LensProfileError('no image size')
  const { entries } = profile
  const target = { focalLength, aperture, distance }
  const weigh = (has) => {
    const carrying = entries.filter(has)
    return carrying.length ? calibrationWeights(carrying, target) : []
  }

  const distortion = weigh(() => true).map(({ entry, weight }) => ({
    weight,
    ratio: radialRatio(entry.perspective, entry, width, height),
    centre: pixels(entry.perspective, entry, width, height).centre,
  }))
  const centre = [0, 1].map((axis) => distortion.reduce((sum, d) => sum + d.weight * d.centre[axis], 0))
  const green = (r) => distortion.reduce((sum, d) => sum + d.weight * d.ratio(r), 0)

  const chromatic = (key) =>
    weigh((e) => e[key]).map(({ entry, weight }) => {
      const greenModel = entry.chromaticGreen ?? entry.perspective
      const greenRatio = radialRatio(greenModel, entry, width, height)
      const fGreen = pixels(greenModel, entry, width, height).f
      const own = entry[key], fOwn = pixels(own, entry, width, height).f
      // The channel's radius over green's distorted radius rg: scale · poly(rg/fGreen) · fOwn/fGreen.
      return { weight, ratio: (r) => own.scale * poly(own.radial, ((r * greenRatio(r)) / fGreen) ** 2) * (fOwn / fGreen) }
    })
  const red = chromatic('chromaticRedGreen'), blue = chromatic('chromaticBlueGreen')
  const toGreen = (leaves) => (leaves.length ? (r) => leaves.reduce((sum, l) => sum + l.weight * l.ratio(r), 0) : () => 1)
  const channel = [toGreen(red), () => 1, toGreen(blue)]

  const vignette = weigh((e) => e.vignette).map(({ entry, weight }) => {
    const { f } = pixels(entry.vignette, entry, width, height)
    return { weight, attenuation: (r) => poly(entry.vignette.params, (r / f) ** 2) }
  })

  return {
    width,
    height,
    centre,
    source: (c, r) => r * green(r) * channel[c](r),
    attenuation: (r) => (vignette.length ? vignette.reduce((sum, v) => sum + v.weight * v.attenuation(r), 0) : 1),
    distortion: true,
    chromaticAberration: red.length > 0 || blue.length > 0,
    vignetting: vignette.length > 0,
  }
}
