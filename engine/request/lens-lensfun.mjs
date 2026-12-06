// Immich fork: a Lensfun lens (tools/lensfun's conversion of Lensfun's database) as a RadialModel
// (lens-model.mjs) at a photograph's focal length, aperture and focus distance, and the Lensfun
// lenses that match a photograph. Our own code from the formulas Lensfun documents; tools/lensfun/
// README.md says where each is stated. Plain JavaScript with no Node APIs: the browser imports it.

// Calibrations whose crop factor is up to this much over the camera's still cover its frame (Lensfun's tolerance).
const CROP_TOLERANCE = 0.96

/**
 * The calibration set a correction kind uses: with a camera crop factor, the set of the largest crop
 * factor not over it by more than the tolerance (Lensfun's choice); without one, the first set.
 */
function chooseSet(lens, kind, crop) {
  const sets = lens.calibrations.filter((s) => s[kind].length > 0)
  if (crop == null) return sets[0] ?? null
  let best = null, ratio = Infinity
  for (const set of sets) {
    const r = crop / set.cropFactor
    if (r >= CROP_TOLERANCE && r < ratio) [best, ratio] = [set, r]
  }
  return best
}

/** Lensfun uses only the first entry's model when a set mixes them. */
const firstModel = (entries) => entries.filter((e) => e.model === entries[0].model)

// Lensfun's Hermite step: tangents from the neighbours' values, or the chord where a neighbour is missing.
function hermite(p0, p1, p2, p3, t) {
  const m1 = p0 === null ? p2 - p1 : (p2 - p0) / 2
  const m2 = p3 === null ? p2 - p1 : (p3 - p1) / 2
  const t2 = t * t, t3 = t2 * t
  return (2 * t3 - 3 * t2 + 1) * p1 + (t3 - 2 * t2 + t) * m1 + (-2 * t3 + 3 * t2) * p2 + (t3 - t2) * m2
}

/**
 * Distortion or TCA terms at a focal length: a calibration at exactly it, the nearest one outside
 * the calibrated range, else a spline through the two calibrations either side and the next one
 * out each way, each term multiplied by its calibration's focal length (`scale`) before and divided
 * by the target's after (Lensfun's lfLens::InterpolateDistortion and InterpolateTCA).
 */
export function interpolateFocal(entries, focal, scale) {
  const spline = [null, null, null, null], dist = [-Infinity, -Infinity, Infinity, Infinity]
  for (const entry of entries) {
    const df = focal - entry.focal
    if (df === 0) return { focal, terms: [...entry.terms] }
    if (df < 0) {
      if (df > dist[1]) [dist[0], dist[1], spline[0], spline[1]] = [dist[1], df, spline[1], entry]
      else if (df > dist[0]) [dist[0], spline[0]] = [df, entry]
    } else if (df < dist[2]) [dist[3], dist[2], spline[3], spline[2]] = [dist[2], df, spline[2], entry]
    else if (df < dist[3]) [dist[3], spline[3]] = [df, entry]
  }
  if (!spline[1] || !spline[2]) {
    const nearest = spline[1] ?? spline[2]
    return nearest ? { focal: nearest.focal, terms: [...nearest.terms] } : null
  }
  const t = (focal - spline[1].focal) / (spline[2].focal - spline[1].focal)
  const terms = spline[1].terms.map((_, i) => {
    const y = spline.map((s) => (s ? s.terms[i] * scale(s.focal, i) : null))
    return hermite(y[0], y[1], y[2], y[3], t) / scale(focal, i)
  })
  return { focal, terms }
}

/**
 * Vignetting terms at a focal length, aperture and distance: Lensfun's inverse-distance weighting
 * (power 3.5) over the calibrations, in a space of focal length across the lens's range, 4/aperture
 * and 0.1/distance; a calibration within 0.0001 is taken as it is, and none within 1 gives null.
 */
export function interpolateVignetting(entries, range, focal, aperture, distance) {
  const span = range[1] - range[0]
  const f = (x) => (span !== 0 ? (x - range[0]) / span : x - range[0])
  const terms = [0, 0, 0]
  let total = 0, nearest = Infinity
  for (const entry of entries) {
    const d = Math.hypot(f(entry.focal) - f(focal), 4 / entry.aperture - 4 / aperture, 0.1 / entry.distance - 0.1 / distance)
    if (d < 0.0001) return { terms: [...entry.terms] }
    nearest = Math.min(nearest, d)
    const weight = 1 / d ** 3.5
    entry.terms.forEach((term, i) => (terms[i] += weight * term))
    total += weight
  }
  if (nearest > 1 || total === 0) return null
  return { terms: terms.map((t) => t / total) }
}

/**
 * A Lensfun lens as a RadialModel, for a photograph `width` × `height` (the original's pixels) at
 * `focalLength` mm, `aperture` (f-number) and `distance` m (null: the set's farthest calibration).
 * `camera` is Lensfun's camera ({ cropFactor }) or null, when its calibrations' own crop factor is
 * used. Each calibration's unit is scaled by the camera's crop factor over the calibration's:
 *   distortion and TCA  r = 1 at half the shorter side of the calibration's frame (its crop factor
 *                       and aspect ratio), i.e. hypot(width, height) / (2·hypot(aspect, 1)) at the
 *                       calibration's own crop factor
 *   vignetting          r = 1 at the calibration frame's corner, hypot(width, height) / 2 likewise
 * Null with no focal length for a zoom, or when no calibration applies. `lensfun` carries the
 * interpolated terms, model names and units in pixels.
 */
export function lensfunModel(lens, camera, { width, height, focalLength, aperture = null, distance = null }) {
  const focal = focalLength ?? (lens.focal[0] === lens.focal[1] ? lens.focal[0] : null)
  if (focal == null) return null
  const crop = camera?.cropFactor ?? null
  const diagonal = Math.hypot(width, height)
  const unit = (set, aspect) => ((crop ?? set.cropFactor) / set.cropFactor) * diagonal / (aspect ? 2 * Math.hypot(set.aspectRatio, 1) : 2)
  const parts = {}

  const distortionSet = chooseSet(lens, 'distortion', crop)
  if (distortionSet) {
    const entries = firstModel(distortionSet.distortion)
    const at = interpolateFocal(entries, focal, (f) => f)
    if (at) parts.distortion = { model: entries[0].model, terms: at.terms, unit: unit(distortionSet, true) }
  }
  const tcaSet = chooseSet(lens, 'tca', crop)
  if (tcaSet) {
    const entries = firstModel(tcaSet.tca)
    const at = interpolateFocal(entries, focal, (f, i) => (i < 2 ? 1 : f))
    if (at) parts.tca = { model: entries[0].model, terms: at.terms, unit: unit(tcaSet, true) }
  }
  const vignettingSet = aperture == null ? null : chooseSet(lens, 'vignetting', crop)
  if (vignettingSet) {
    const entries = firstModel(vignettingSet.vignetting)
    const far = distance ?? Math.max(...entries.map((e) => e.distance))
    const at = interpolateVignetting(entries, lens.focal, focal, aperture, far)
    if (at) parts.vignetting = { model: entries[0].model, terms: at.terms, unit: unit(vignettingSet, false) }
  }
  if (!parts.distortion && !parts.tca && !parts.vignetting) return null

  const green = parts.distortion ? distortionSource(parts.distortion) : (r) => r
  const channel = parts.tca ? tcaSource(parts.tca) : (_, rd) => rd
  const attenuation = parts.vignetting ? paAttenuation(parts.vignetting) : () => 1
  const size = Math.min(width, height) / 2
  const [dx, dy] = lens.centre ?? [0, 0]
  return {
    width,
    height,
    centre: [width / 2 + size * dx, height / 2 + size * dy],
    // Distortion moves all three channels; TCA then moves red and blue from where it put them.
    source: (c, r) => channel(c, green(r)),
    attenuation,
    distortion: Boolean(parts.distortion),
    chromaticAberration: Boolean(parts.tca),
    vignetting: Boolean(parts.vignetting),
    lensfun: { focal, cropFactor: crop, ...parts },
  }
}

/**
 * Distortion, with u the corrected radius over the unit: poly5 r_d = u(1 + k1·u² + k2·u⁴); ptlens
 * r_d = u(a·u³ + b·u² + c·u + d), d = 1 − a − b − c, and poly3 as ptlens with b = k1. Lensfun
 * corrects the PT models with the corrected image enlarged by 1/d, so the centre keeps its scale:
 * the polynomial is taken at u/d.
 */
function distortionSource({ model, terms, unit }) {
  if (model === 'poly5') {
    const [k1, k2] = terms
    return (r) => {
      const u = r / unit
      return r * (1 + k1 * u * u + k2 * u ** 4)
    }
  }
  const [a, b, c] = model === 'poly3' ? [0, terms[0], 0] : terms
  const d = 1 - a - b - c
  return (r) => {
    const u = r / unit / d
    return (r / d) * (a * u ** 3 + b * u * u + c * u + d)
  }
}

/** TCA on the distorted radius u (over its unit): linear r_c = k_c·u; poly3 r_c = u(b_c·u² + c_c·u + v_c). */
function tcaSource({ model, terms, unit }) {
  if (model === 'linear') {
    const [kr, kb] = terms
    return (c, rd) => (c === 0 ? kr * rd : c === 2 ? kb * rd : rd)
  }
  const [vr, vb, cr, cb, br, bb] = terms
  return (c, rd) => {
    if (c === 1) return rd
    const u = rd / unit
    return c === 0 ? rd * (br * u * u + cr * u + vr) : rd * (bb * u * u + cb * u + vb)
  }
}

/** Vignetting (pa): the original's light over the scene's, 1 + k1·u² + k2·u⁴ + k3·u⁶. */
function paAttenuation({ terms: [k1, k2, k3], unit }) {
  return (r) => {
    const u2 = (r / unit) ** 2
    return 1 + k1 * u2 + k2 * u2 * u2 + k3 * u2 ** 3
  }
}

// --- Matching ---

const normal = (s) => (s ?? '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()
const spellings = (entry, key) => [entry[key], ...Object.values(entry.localised ?? {}).map((l) => l[key])].map(normal)

/** Lensfun's camera for EXIF's make and model: equal to any of its spellings, ignoring case and spacing. */
export function findLensfunCamera(cameras, { cameraMake, cameraModel }) {
  const make = normal(cameraMake), model = normal(cameraModel)
  if (!make || !model) return null
  return cameras.cameras.find((c) => spellings(c, 'maker').includes(make) && spellings(c, 'model').includes(model)) ?? null
}

const PUNCTUATION = '!"#$%&\'()*+,-./:;<=>?@[\\]^_`{|}~'
const isDigit = (c) => c >= '0' && c <= '9'
const isPunct = (c) => PUNCTUATION.includes(c)
const isSpace = (c) => /\s/.test(c)

/**
 * A lens name's words, as Lensfun compares them: runs of digits (with points; a trailing ".0"
 * dropped), of punctuation, or of anything else; lone punctuation and a lone "f" left out, but
 * not "+" or "*"; lower case; sorted.
 */
export function lensWords(name) {
  const words = []
  const s = name ?? ''
  for (let i = 0; i < s.length; ) {
    if (isSpace(s[i])) {
      i++
      continue
    }
    const start = i++
    let word
    if (isDigit(s[start])) {
      while (i < s.length && (isDigit(s[i]) || s[i] === '.')) i++
      word = s.slice(start, i)
      if (word.length >= 2 && word.endsWith('.0')) word = word.slice(0, -2)
    } else if (isPunct(s[start])) {
      while (i < s.length && isPunct(s[i])) i++
      word = s.slice(start, i)
    } else {
      while (i < s.length && !isSpace(s[i]) && !isDigit(s[i]) && !isPunct(s[i])) i++
      word = s.slice(start, i)
    }
    if (word.length === 1 && (isPunct(word) || word.toLowerCase() === 'f') && word !== '*' && word !== '+') continue
    words.push(word.toLowerCase())
  }
  return words.sort()
}

/** How many of `pattern`'s words `match` holds, each used once; null unless it holds them all. */
function commonWords(pattern, match) {
  const left = [...match]
  for (const word of pattern) {
    const at = left.indexOf(word)
    if (at < 0) return null
    left.splice(at, 1)
  }
  return pattern.length
}

/** The focal range a name states ("12-60mm", "50 mm"), or null. */
function namedFocal(name) {
  const m = /(\d+(?:\.\d+)?)(?:\s*-\s*(\d+(?:\.\d+)?))?\s*mm/i.exec(name ?? '')
  return m ? [Number(m[1]), Number(m[2] ?? m[1])] : null
}

// Lensfun's crop score: best for a camera a little smaller than the calibration's frame.
function cropScore(lens, crop) {
  let score = 0
  for (const { cropFactor: c } of lens.calibrations) {
    if (crop < c * CROP_TOLERANCE) continue
    const s = crop >= c * 1.41 ? 2 : crop >= c * 1.31 ? 4 : crop >= c * 1.21 ? 6 : crop >= c * 1.11 ? 8 : crop >= c * 1.01 ? 10 : crop >= c ? 5 : 3
    score = Math.max(score, s)
  }
  return score
}

/**
 * The lenses of `lenses` (one maker's file, or several concatenated) that match a photograph, best
 * first. `cameras` is cameras.json. Rule (after Lensfun's lfDatabase::FindLenses):
 *  - With the camera in Lensfun's list, a lens must fit its mount (10 points; 9 for a mount Lensfun
 *    lists as compatible) and have a calibration whose crop factor is not over the camera's by more
 *    than the tolerance (Lensfun's crop score, 2–10 points).
 *  - With a lens model recorded, every word of it must be in the Lensfun lens's name or one of its
 *    translations (80 points × the share of the two names' words in common), and a focal range both
 *    names state must agree.
 *  - With none recorded, only a fixed-lens camera's own lens matches (its mount is not a Lensfun
 *    mount, and the lens has it).
 * Ties go to the model name's order.
 */
export function matchLensfun(lenses, cameras, { cameraMake, cameraModel, lensModel }) {
  const camera = findLensfunCamera(cameras, { cameraMake, cameraModel })
  const mounts = new Map(cameras.mounts.map((m) => [m.name, m.compat]))
  const pattern = lensWords(lensModel)
  const patternFocal = namedFocal(lensModel)
  const scored = []
  for (const lens of lenses) {
    let score = 0
    if (camera) {
      if (lens.mounts.includes(camera.mount)) score += 10
      else if ((mounts.get(camera.mount) ?? []).some((m) => lens.mounts.includes(m))) score += 9
      else continue
      const crop = cropScore(lens, camera.cropFactor)
      if (crop === 0) continue
      score += crop
    }
    if (pattern.length > 0) {
      let best = 0
      for (const name of [lens.model, ...Object.values(lens.localised ?? {}).map((l) => l.model)]) {
        const words = lensWords(name)
        const common = commonWords(pattern, words)
        if (common !== null) best = Math.max(best, (2 * common) / (pattern.length + words.length))
      }
      if (best === 0) continue
      const focal = namedFocal(lens.model)
      if (patternFocal && focal && (patternFocal[0] !== focal[0] || patternFocal[1] !== focal[1])) continue
      score += 80 * best
    } else if (!camera || mounts.has(camera.mount) || !lens.mounts.includes(camera.mount)) continue
    scored.push({ lens, score })
  }
  scored.sort((a, b) => b.score - a.score || (a.lens.model < b.lens.model ? -1 : a.lens.model > b.lens.model ? 1 : 0))
  return scored.map((s) => s.lens)
}

/**
 * The makers in index.json whose lens files to load for a photograph: those whose name is among
 * the words of the lens's make and model or the camera's make (Lensfun's camera spellings
 * included, so "NIKON CORPORATION" finds Nikon), sorted.
 */
export function lensfunMakers(index, cameras, { cameraMake, cameraModel, lensMake, lensModel }) {
  const camera = findLensfunCamera(cameras, { cameraMake, cameraModel })
  const text = [lensMake, lensModel, cameraMake, ...(camera ? spellings(camera, 'maker') : [])].map(normal).join(' ')
  const words = ` ${text.replace(/[^\p{L}\p{N}]+/gu, ' ')} `
  return index.makers
    .map((m) => m.maker)
    .filter((maker) => {
      const name = normal(maker).replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
      return name && words.includes(` ${name} `)
    })
    .sort()
}
