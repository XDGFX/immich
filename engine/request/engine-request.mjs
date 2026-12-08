// Immich fork: the engine request (README.md beside this file) parsed against schema.json and turned
// into what Fotufilm's engine takes. The browser bundle (engine/web/immich-engine.js) and
// immich-render (engine/render/) both render through this one module, so a request means the same
// thing on both.
import { whiteBalanceGains } from '../fotufilm/web/src/color-controls.js'
import { defaultEdit } from '../fotufilm/web/src/editor-state.js'
import schema from './schema.json' with { type: 'json' }
import { detailParameters, kernelSlots } from './immich-controls.mjs'
import { geometryPlan } from './geometry.mjs'
import { maskBlob } from './masks.mjs'
import { LensUnavailableError, lensModelFor } from './lens.mjs'
import { lensTable } from './lens-model.mjs'

export { LensUnavailableError }

export const REQUEST_VERSION = 6
/** The most brush points, and strokes, one request may carry across all its masks. */
export const MASK_LIMITS = { points: 200000, strokes: 5000 }
export const PROCESS_VERSIONS = schema.properties.processVersion.enum
/** The camera profiles a request can name; absent is Camera default (README.md). */
export const CAMERA_PROFILES = schema.properties.cameraProfile.enum

/** A request that breaks the schema. `field` is its dotted path, as `light.contrast`. */
export class EngineRequestError extends Error {
  constructor(field, message) {
    super(`${field}: ${message}`)
    this.name = 'EngineRequestError'
    this.field = field
  }
}

const resolve = (node) => (node.$ref ? schema.$defs[node.$ref.split('/').pop()] : node)
const typeOf = (value) =>
  value === null ? 'null' : Number.isInteger(value) ? 'integer' : Array.isArray(value) ? 'array' : typeof value

/** The value with every default filled in, or an EngineRequestError. `version` is the request's. */
function check(node, value, path, version) {
  node = resolve(node)
  const field = path || '(request)'
  // A field newer than the request's version is refused: an older request keeps its meaning.
  if (value !== undefined && node.since > version) throw new EngineRequestError(field, `needs requestVersion ${node.since}`)
  // A group that may be null (lens.profile): null, and its default, stand as they are.
  if (node.properties && [node.type].flat().includes('null') && (value === null || (value === undefined && node.default === null)))
    return null
  // One of several object shapes, told apart by one field (a mask component's `kind`).
  if (node.oneOf) {
    if (typeOf(value) !== 'object') throw new EngineRequestError(field, 'must be an object')
    const branches = node.oneOf.map(resolve)
    const kinds = branches.map((branch) => branch.properties[node.discriminator].const)
    const branch = branches[kinds.indexOf(value[node.discriminator])]
    if (!branch) throw new EngineRequestError(`${field}.${node.discriminator}`, `must be one of ${kinds.join(', ')}`)
    return check(branch, value, path, version)
  }
  if (node.type === 'object' || node.properties) {
    if (value === undefined) value = {}
    if (typeOf(value) !== 'object') throw new EngineRequestError(field, 'must be an object')
    for (const key of Object.keys(value))
      if (!Object.hasOwn(node.properties, key)) throw new EngineRequestError(path ? `${path}.${key}` : key, 'is not a field')
    for (const key of node.required ?? [])
      if (value[key] === undefined) throw new EngineRequestError(path ? `${path}.${key}` : key, 'is required')
    return Object.fromEntries(
      Object.entries(node.properties).map(([key, child]) => [
        key,
        check(child, value[key], path ? `${path}.${key}` : key, version),
      ]),
    )
  }
  if (value === undefined) return structuredClone(node.default)
  if (node.type === 'array') {
    if (!Array.isArray(value)) throw new EngineRequestError(field, 'must be an array')
    if (value.length < node.minItems || value.length > node.maxItems)
      throw new EngineRequestError(field, `must have ${node.minItems} to ${node.maxItems} items`)
    return value.map((item, i) => check(node.items, item, `${field}.${i}`, version))
  }
  if ('const' in node && value !== node.const) throw new EngineRequestError(field, `must be ${node.const}`)
  if (node.enum && !node.enum.includes(value)) throw new EngineRequestError(field, `must be one of ${node.enum.join(', ')}`)
  const types = [node.type ?? []].flat()
  const type = typeOf(value)
  if (types.length && !types.includes(type) && !(type === 'integer' && types.includes('number')))
    throw new EngineRequestError(field, `must be ${types.join(' or ')}`)
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new EngineRequestError(field, 'must be finite')
    if (value < node.minimum || value > node.maximum)
      throw new EngineRequestError(field, `must be from ${node.minimum} to ${node.maximum}`)
  }
  if (typeof value === 'string' && node.pattern && !new RegExp(node.pattern).test(value))
    throw new EngineRequestError(field, `must match ${node.pattern}`)
  return value
}

/** Parses an engine request: every field filled in, or an EngineRequestError naming the field. */
export function parseEngineRequest(request) {
  const version = check(schema.properties.requestVersion, request?.requestVersion, 'requestVersion', REQUEST_VERSION)
  const parsed = check(schema, request, '', version)
  for (const channel of ['rgb', 'red', 'green', 'blue']) {
    const points = parsed.curve.point[channel]
    points.forEach(([x], i) => {
      if (i > 0 && !(x > points[i - 1][0]))
        throw new EngineRequestError(`curve.point.${channel}.${i}`, 'must lie right of the point before it')
    })
  }
  const { shadowSplit, midtoneSplit, highlightSplit } = parsed.curve.parametric
  if (!(shadowSplit < midtoneSplit)) throw new EngineRequestError('curve.parametric.midtoneSplit', 'must be above shadowSplit')
  if (!(midtoneSplit < highlightSplit)) throw new EngineRequestError('curve.parametric.highlightSplit', 'must be above midtoneSplit')
  const { crop, lens } = parsed
  if (crop.left === crop.right && crop.top === crop.bottom)
    throw new EngineRequestError('crop.right', 'must not be the same corner as crop.left and crop.top')
  const profile = lens.profile
  if (profile) {
    if (profile.source === undefined) throw new EngineRequestError('lens.profile.source', 'is required')
    const adobe = profile.source === 'adobe'
    if (adobe && profile.file === undefined && profile.digest === undefined)
      throw new EngineRequestError('lens.profile', 'an Adobe profile needs its file, its digest, or both')
    if (!adobe && (profile.maker === undefined || profile.model === undefined))
      throw new EngineRequestError('lens.profile', 'a Lensfun lens needs its maker and model')
    for (const key of adobe ? ['maker', 'model'] : ['file', 'digest'])
      if (profile[key] !== undefined) throw new EngineRequestError(`lens.profile.${key}`, `is not a field of ${adobe ? 'an Adobe profile' : 'a Lensfun lens'}`)
    if (lens.builtIn && lens.enabled)
      throw new EngineRequestError('lens.builtIn', 'a lens profile in use replaces built-in correction: send builtIn false')
  }
  let points = 0, strokes = 0
  for (const mask of parsed.masks)
    for (const comp of mask.comps)
      for (const stroke of comp.strokes ?? []) {
        strokes += 1
        points += stroke.pts.length
      }
  if (points > MASK_LIMITS.points) throw new EngineRequestError('masks', `carry at most ${MASK_LIMITS.points} brush points in all`)
  if (strokes > MASK_LIMITS.strokes) throw new EngineRequestError('masks', `carry at most ${MASK_LIMITS.strokes} brush strokes in all`)
  // Filled in, an older request is this version's at its defaults, and parses again as one.
  parsed.requestVersion = REQUEST_VERSION
  return parsed
}

const BANDS = ['shadows', 'midtones', 'highlights']
const AXES = ['warmth', 'tint', 'level']
const capital = (word) => word[0].toUpperCase() + word.slice(1)

/**
 * What the geometry stage is planned from (geometry.mjs geometryPlan's inputs), or null when a
 * parsed request's crop and lens change nothing; geometryFor plans it at the render's scale. `context` is the host's: `photograph` ({ width, height } at full size,
 * after the orientation), `maxEdge` (the render's long edge at most; none for full size),
 * `lensData` (lens-builtin.mjs readLensData of the original), and for a lens profile `adobe` or
 * `lensfun` (lens.mjs lensModelFor). Throws a LensUnavailableError for lens data the host lacks.
 */
export function geometryInputs(parsed, context) {
  const { crop, lens } = parsed
  const cropping = crop.enabled && (crop.quarterTurns || crop.mirror || crop.angle || crop.left || crop.top || crop.right !== 1 || crop.bottom !== 1)
  const correcting = lens.builtIn || (lens.enabled && lens.profile) || lens.vignetteAmount || lens.manualDistortion
  if (!cropping && !correcting) return null
  const { photograph } = context
  if (!photograph) throw new EngineRequestError(cropping ? 'crop' : 'lens', "needs the photograph's size, which the host gives")
  const orientation = context.lensData?.orientation ?? 1
  const decoded = orientation >= 5 ? { width: photograph.height, height: photograph.width } : photograph
  let model = lensModelFor(lens, { decoded, lensData: context.lensData, adobe: context.adobe, lensfun: context.lensfun })
  // Manual distortion alone bends about the photograph's centre.
  if (!model && lens.manualDistortion)
    model = { ...decoded, centre: [decoded.width / 2, decoded.height / 2], source: (_, r) => r, attenuation: () => 1, distortion: false, chromaticAberration: false, vignetting: false }
  return { crop, lens, photograph, orientation, model, table: lensTable(model, lens) }
}

function geometryFor(parsed, context) {
  const inputs = geometryInputs(parsed, context)
  if (!inputs) return null
  const { crop, lens, ...shot } = inputs
  const full = geometryPlan({ crop, lens }, { ...shot, scale: 1 })
  if (!full) return null
  const longest = Math.max(full.frame.width, full.frame.height)
  const scale = context.maxEdge ? Math.min(1, context.maxEdge / longest) : 1
  const plan = scale === 1 ? full : geometryPlan({ crop, lens }, { ...shot, scale })
  return { width: plan.output.width, height: plan.output.height, inputScale: scale, values: plan.values, table: plan.table }
}

// The request's film settings by Fotufilm's own field, each with the value that leaves the stock as
// it is. The grain model's size and colour are read only with that model.
const FILM_SETTINGS = [
  ['halation', 'halation', 0],
  ['push', 'push', 0],
  ['bleach', 'bleach', 0],
  ['expired', 'expired', 0],
  ['grainModel', 'grainModel', 'clump'],
  ['grainMottle', 'grainMottle', 'film'],
  ['grainSize', 'filmGrainSize', 1],
  ['colourGrain', 'filmColourGrain', 1],
]

/** The film's profile settings a request asks for: those that differ from the stock's own. */
export function filmSettings(film) {
  const settings = {}
  for (const [key, field, own] of FILM_SETTINGS) {
    if ((key === 'grainSize' || key === 'colourGrain') && film.grainModel !== 'film') continue
    if (film[key] !== own) settings[field] = film[key]
  }
  return settings
}

/**
 * What Fotufilm's engine renders for a request: its editor's edit and, for the Linux host, the
 * film settings it reads beside it. `host` is 'browser' or 'linux'. The Linux host is handed the
 * browser's white-balance gains rather than a temperature and tint, since it would otherwise move
 * the scene's light spectrally where the browser multiplies RGB. Switched-off groups render at
 * their defaults.
 */
export function fotufilmRequest(request, host, context = {}) {
  if (host !== 'browser' && host !== 'linux') throw new Error(`Unknown host ${host}.`)
  const parsed = parseEngineRequest(request)
  const defaults = parseEngineRequest({})
  const geometry = geometryFor(parsed, context)
  const on = (group) => (parsed[group].enabled ? parsed[group] : defaults[group])
  const film = parsed.film.enabled && parsed.film.stock ? parsed.film : null
  const light = on('light'), colour = on('colour'), grade = on('grade'), grain = on('grain')

  const edit = defaultEdit(film?.stock ?? null)
  edit.medium = film?.medium ?? null
  edit.localTone = light.localTone
  edit.seed = parsed.seed
  Object.assign(edit.params, {
    ev: light.exposure,
    temperature: light.temperature,
    tint: light.tint,
    highlights: light.highlights,
    shadows: light.shadows,
    saturation: colour.saturation,
    vibrance: colour.vibrance,
    grain: film ? film.grain : 1,
    immichContrast: light.contrast,
    immichWhites: light.whites,
    immichBlacks: light.blacks,
    immichGrainAmount: grain.amount,
    immichGrainSize: grain.size,
    immichGrainRoughness: grain.roughness,
    immichGrainSeed: parsed.seed,
    // The film's strength, blended with the scene printed as Film off prints it, at Film off's
    // exposure gain (Immich/Stages.h film_strength).
    immichStrength: film ? film.strength : 100,
    immichPlainGain: 2 ** light.exposure,
  })
  // Halation, push, bleach, expiry and the grain's character are film settings: the film's profile
  // is solved again at them, by the browser's profile builder and the Linux host alike. A setting at
  // the stock's own (its default) is not asked for, so a film with none renders as it always has.
  const settings = film ? filmSettings(film) : {}
  edit.profile = { ...edit.profile, ...settings }
  for (const band of BANDS)
    for (const axis of AXES) edit.params[`grade${capital(band)}${capital(axis)}`] = grade[band][axis]
  // Our stages beyond the first block (immich-controls.mjs): the kernels' slots from 14 on, the
  // scene pass's parameters (null when it has nothing to do) and the masks it applies (masks.mjs).
  const masks = maskBlob(parsed, defaults, context)
  edit.immich = { slots: kernelSlots(parsed, defaults), detail: detailParameters(parsed, defaults, masks !== null), masks, geometry }

  if (host === 'browser') return { edit }
  const [r, g, b] = whiteBalanceGains(light.temperature, light.tint)
  Object.assign(edit.params, {
    temperature: 6504,
    tint: 0,
    immichWhiteBalanceR: r,
    immichWhiteBalanceG: g,
    immichWhiteBalanceB: b,
  })
  return {
    edit,
    profileRequest: {
      controls: settings,
      format: edit.format,
      medium: edit.medium,
      filters: edit.filters,
      filterMetering: edit.filterMetering,
    },
  }
}
