#!/usr/bin/env node
// Immich fork: Lensfun's lens database (its data/db/*.xml, CC BY-SA 3.0) converted to the JSON the
// engine reads (request/lens-lensfun.mjs): index.json, cameras.json, one file of lenses per maker,
// and LENSFUN-DATA-LICENSE.txt. Only the data is read; Lensfun's library (LGPL) is not used.
// The output is deterministic: sorted, numbers as JavaScript prints them, no dates.
//
//   node engine/tools/lensfun/convert.mjs --db LENSFUN/data/db --commit SHA --out DIR [--licence FILE]
//
// FILE is Lensfun's copy of the licence (docs/cc-by-sa-3.0.txt), appended to the notice. DIR must
// be empty or absent. README.md beside this file has the formats.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const FORMAT = 1
export const REPOSITORY = 'https://github.com/lensfun/lensfun'
export const LICENCE = Object.freeze({
  name: 'CC BY-SA 3.0',
  url: 'https://creativecommons.org/licenses/by-sa/3.0/',
  attribution: 'Lens and camera data from the Lensfun project (https://lensfun.github.io), by the Lensfun contributors, licensed under CC BY-SA 3.0. Converted to JSON for this Immich fork’s photo editor: the values are unchanged; a lens Lensfun lists once per sensor size is one entry here, and lenses without calibration data are left out.',
})

/** A file Lensfun's database cannot be read from. */
export class LensfunDataError extends Error {
  constructor(message) {
    super(message)
    this.name = 'LensfunDataError'
  }
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }

function decode(text, where) {
  let out = ''
  for (let i = 0; i < text.length; ) {
    const amp = text.indexOf('&', i)
    if (amp < 0) return out + text.slice(i)
    const semi = text.indexOf(';', amp)
    if (semi < 0) throw new LensfunDataError(`${where}: an & with no ;`)
    const name = text.slice(amp + 1, semi)
    let char
    if (name.startsWith('#x')) char = String.fromCodePoint(Number.parseInt(name.slice(2), 16))
    else if (name.startsWith('#')) char = String.fromCodePoint(Number.parseInt(name.slice(1), 10))
    else if (Object.hasOwn(ENTITIES, name)) char = ENTITIES[name]
    else throw new LensfunDataError(`${where}: unknown entity &${name};`)
    out += text.slice(i, amp) + char
    i = semi + 1
  }
  return out
}

const isSpace = (c) => c === ' ' || c === '\t' || c === '\n' || c === '\r'
const isNameChar = (c) => c !== undefined && !isSpace(c) && c !== '=' && c !== '>' && c !== '/' && c !== '<' && c !== '"' && c !== "'"

/**
 * The element tree of an XML document as simple as Lensfun's: elements, attributes, text, the five
 * named entities and character references, comments, a declaration and a DOCTYPE without an
 * internal subset. Anything else (CDATA, processing instructions) is refused.
 * An element is `{ name, attributes, children, text }`, text being its own text, trimmed.
 */
export function parseXML(xml, file = 'XML') {
  const root = { name: null, attributes: {}, children: [], text: '' }
  const stack = [root]
  let i = 0
  const fail = (why) => {
    const line = xml.slice(0, i).split('\n').length
    throw new LensfunDataError(`${file}:${line}: ${why}`)
  }
  const skipPast = (end) => {
    const at = xml.indexOf(end, i)
    if (at < 0) fail(`no closing ${end}`)
    i = at + end.length
  }
  while (i < xml.length) {
    const lt = xml.indexOf('<', i)
    const text = xml.slice(i, lt < 0 ? xml.length : lt)
    if (text.trim()) stack.at(-1).text += decode(text, file)
    if (lt < 0) break
    i = lt
    if (xml.startsWith('<!--', i)) skipPast('-->')
    else if (xml.startsWith('<?xml', i) && stack.length === 1 && root.children.length === 0) skipPast('?>')
    else if (xml.startsWith('<!DOCTYPE', i)) {
      const close = xml.indexOf('>', i)
      if (close < 0 || xml.slice(i, close).includes('[')) fail('a DOCTYPE with an internal subset')
      i = close + 1
    } else if (xml.startsWith('</', i)) {
      i += 2
      const start = i
      while (isNameChar(xml[i])) i++
      const name = xml.slice(start, i)
      while (isSpace(xml[i])) i++
      if (xml[i] !== '>') fail(`a malformed </${name}`)
      i++
      const open = stack.pop()
      if (stack.length === 0 || open.name !== name) fail(`</${name}> closes <${open.name}>`)
    } else if (xml[i + 1] === '!' || xml[i + 1] === '?') {
      fail('CDATA or a processing instruction')
    } else {
      i++
      const start = i
      while (isNameChar(xml[i])) i++
      const name = xml.slice(start, i)
      if (!name) fail('an element with no name')
      const element = { name, attributes: {}, children: [], text: '' }
      for (;;) {
        while (isSpace(xml[i])) i++
        if (xml[i] === '>' || xml.startsWith('/>', i)) break
        const nameStart = i
        while (isNameChar(xml[i])) i++
        const attribute = xml.slice(nameStart, i)
        while (isSpace(xml[i])) i++
        if (!attribute || xml[i] !== '=') fail(`a malformed attribute in <${name}>`)
        i++
        while (isSpace(xml[i])) i++
        const quote = xml[i]
        if (quote !== '"' && quote !== "'") fail(`an unquoted attribute in <${name}>`)
        const end = xml.indexOf(quote, i + 1)
        if (end < 0) fail(`an unterminated attribute in <${name}>`)
        if (Object.hasOwn(element.attributes, attribute)) fail(`a repeated attribute ${attribute} in <${name}>`)
        element.attributes[attribute] = decode(xml.slice(i + 1, end), file)
        i = end + 1
      }
      stack.at(-1).children.push(element)
      if (xml[i] === '>') {
        i++
        stack.push(element)
      } else i += 2
    }
  }
  if (stack.length !== 1) fail(`<${stack.at(-1).name}> is never closed`)
  for (const element of walk(root)) element.text = element.text.trim()
  if (root.children.length !== 1) fail('not one root element')
  return root.children[0]
}

function* walk(element) {
  yield element
  for (const child of element.children) yield* walk(child)
}

const number = (value, where) => {
  const n = Number(value)
  if (value === undefined || value.trim() === '' || !Number.isFinite(n)) throw new LensfunDataError(`${where}: not a number: ${value}`)
  return n
}

/** The untranslated text of a name element and its translations ({ lang: text }), as Lensfun keeps both. */
function names(parent, tag) {
  let plain = null
  const localised = {}
  for (const child of parent.children.filter((c) => c.name === tag)) {
    if (child.attributes.lang) localised[child.attributes.lang] = child.text
    else plain = child.text
  }
  return { plain, localised }
}

const aspect = (text, where) => {
  const colon = text.indexOf(':')
  return colon < 0 ? number(text, where) : number(text.slice(0, colon), where) / number(text.slice(colon + 1), where)
}

// Lensfun's attribute names per model, in the order request/lens-lensfun.mjs reads `terms`; each
// with its default when absent.
export const MODELS = Object.freeze({
  distortion: { poly3: { k1: 0 }, poly5: { k1: 0, k2: 0 }, ptlens: { a: 0, b: 0, c: 0 } },
  tca: { linear: { kr: 1, kb: 1 }, poly3: { vr: 1, vb: 1, cr: 0, cb: 0, br: 0, bb: 0 } },
  vignetting: { pa: { k1: 0, k2: 0, k3: 0 } },
})

const KEYS = { distortion: ['focal', 'real-focal'], tca: ['focal'], vignetting: ['focal', 'aperture', 'distance'] }

function calibrationEntry(kind, element, where, skipped) {
  const { model = 'none', ...rest } = element.attributes
  if (model === 'none') return null
  const terms = MODELS[kind][model]
  if (!terms) {
    skipped[`${kind} ${model}`] = (skipped[`${kind} ${model}`] ?? 0) + 1
    return null
  }
  const entry = { model }
  for (const key of KEYS[kind]) {
    if (key === 'real-focal') {
      if (rest[key] !== undefined) entry.realFocal = number(rest[key], where)
    } else entry[key] = number(rest[key], `${where} ${kind} ${key}`)
  }
  entry.terms = Object.entries(terms).map(([name, fallback]) => (rest[name] === undefined ? fallback : number(rest[name], `${where} ${kind} ${name}`)))
  for (const key of Object.keys(rest)) {
    if (!KEYS[kind].includes(key) && !(key in terms)) throw new LensfunDataError(`${where}: unknown attribute ${key} for ${kind} ${model}`)
  }
  return entry
}

function convertLens(element, where, skipped) {
  const maker = names(element, 'maker'), model = names(element, 'model')
  if (!maker.plain || !model.plain) throw new LensfunDataError(`${where}: a lens without a maker or model`)
  const at = `${where} (${maker.plain} ${model.plain})`
  const text = (tag) => element.children.find((c) => c.name === tag)?.text
  const cropFactor = text('cropfactor') === undefined ? 1 : number(text('cropfactor'), `${at} cropfactor`)
  const aspectRatio = text('aspect-ratio') === undefined ? 1.5 : aspect(text('aspect-ratio'), `${at} aspect-ratio`)
  const mounts = element.children.filter((c) => c.name === 'mount').map((c) => c.text)
  if (mounts.length === 0) throw new LensfunDataError(`${at}: no mount`)
  const centreElement = element.children.find((c) => c.name === 'center')
  const centre = centreElement ? [number(centreElement.attributes.x ?? '0', at), number(centreElement.attributes.y ?? '0', at)] : [0, 0]
  const sets = new Map()
  for (const calibration of element.children.filter((c) => c.name === 'calibration')) {
    const set = {
      cropFactor: calibration.attributes.cropfactor === undefined ? cropFactor : number(calibration.attributes.cropfactor, at),
      aspectRatio: calibration.attributes['aspect-ratio'] === undefined ? aspectRatio : aspect(calibration.attributes['aspect-ratio'], at),
    }
    const key = `${set.cropFactor} ${set.aspectRatio}`
    if (!sets.has(key)) sets.set(key, { ...set, distortion: [], tca: [], vignetting: [] })
    for (const child of calibration.children) {
      if (!(child.name in MODELS)) continue
      const entry = calibrationEntry(child.name, child, at, skipped)
      if (entry) sets.get(key)[child.name].push(entry)
    }
  }
  // The focal range Lensfun weighs vignetting calibrations across: <focal>, widened to the calibrations'.
  const focals = [...sets.values()].flatMap((s) => [...s.distortion, ...s.tca, ...s.vignetting].map((e) => e.focal))
  const focalElement = element.children.find((c) => c.name === 'focal')
  if (focalElement?.attributes.value !== undefined) focals.push(number(focalElement.attributes.value, at))
  for (const end of ['min', 'max']) if (focalElement?.attributes[end] !== undefined) focals.push(number(focalElement.attributes[end], at))
  return {
    maker: maker.plain,
    model: model.plain,
    mounts,
    type: text('type') ?? 'rectilinear',
    focals,
    centre,
    localised: localisedNames(maker, model),
    sets: [...sets.values()],
  }
}

/**
 * One lens of the output from every <lens> of that maker and model: Lensfun has some lenses once
 * per sensor size they were calibrated on, which here are calibration sets of one lens.
 */
function mergeLenses(parts) {
  const [first] = parts
  const sets = new Map()
  for (const set of parts.flatMap((p) => p.sets)) {
    const key = `${set.cropFactor} ${set.aspectRatio}`
    if (!sets.has(key)) sets.set(key, { cropFactor: set.cropFactor, aspectRatio: set.aspectRatio, distortion: [], tca: [], vignetting: [] })
    for (const kind of ['distortion', 'tca', 'vignetting']) sets.get(key)[kind].push(...set[kind])
  }
  // Entries keep Lensfun's order: it takes the first one's model, and the first of two at one focal length.
  const calibrations = [...sets.values()]
    .filter((s) => s.distortion.length || s.tca.length || s.vignetting.length)
    .sort((a, b) => a.cropFactor - b.cropFactor || a.aspectRatio - b.aspectRatio)
  const focals = parts.flatMap((p) => p.focals)
  const lens = {
    maker: first.maker,
    model: first.model,
    mounts: [...new Set(parts.flatMap((p) => p.mounts))],
    // The smallest crop factor calibrated: the largest sensor the data covers.
    cropFactor: calibrations[0].cropFactor,
    type: first.type,
    focal: [Math.min(...focals), Math.max(...focals)],
  }
  const centre = parts.find((p) => p.centre[0] !== 0 || p.centre[1] !== 0)?.centre
  if (centre) lens.centre = centre
  const localised = Object.assign({}, ...parts.map((p) => p.localised ?? {}))
  if (Object.keys(localised).length) lens.localised = Object.fromEntries(Object.entries(localised).sort(([a], [b]) => compare(a, b)))
  lens.calibrations = calibrations
  return lens
}

function localisedNames(maker, model) {
  const langs = [...new Set([...Object.keys(maker.localised), ...Object.keys(model.localised)])].sort()
  if (langs.length === 0) return null
  return Object.fromEntries(langs.map((lang) => [lang, { maker: maker.localised[lang] ?? maker.plain, model: model.localised[lang] ?? model.plain }]))
}

function convertCamera(element, where) {
  const maker = names(element, 'maker'), model = names(element, 'model'), variant = names(element, 'variant')
  const mount = element.children.find((c) => c.name === 'mount')?.text
  const crop = element.children.find((c) => c.name === 'cropfactor')?.text
  if (!maker.plain || !model.plain || !mount || crop === undefined) throw new LensfunDataError(`${where}: an incomplete camera`)
  const camera = { maker: maker.plain, model: model.plain, mount, cropFactor: number(crop, `${where} cropfactor`) }
  if (variant.plain) camera.variant = variant.plain
  const localised = localisedNames(maker, model)
  if (localised) camera.localised = localised
  return camera
}

const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0)
const caseless = (a, b) => compare(a.toLowerCase(), b.toLowerCase()) || compare(a, b)

/** A maker's file name: lower-case ASCII letters and digits (accents dropped), runs of anything else as one hyphen. */
export function makerSlug(maker) {
  const slug = maker.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  return slug || [...maker].map((c) => c.codePointAt(0).toString(16)).join('-')
}

/**
 * Lensfun's database files ([{ name, text }]) as our JSON: `{ index, cameras, makers }`, `makers`
 * mapping each maker file's name (`lenses/<slug>.json`) to its content. A later file's lens with
 * the same maker, model and mounts replaces an earlier one's, as a later definition overrides in
 * Lensfun.
 */
export function convertDatabase(files, { commit }) {
  if (!/^[0-9a-f]{40}$/.test(commit ?? '')) throw new LensfunDataError('the commit must be 40 hex digits')
  const lenses = new Map(), cameras = new Map(), mounts = new Map(), skipped = {}
  for (const { name, text } of [...files].sort((a, b) => compare(a.name, b.name))) {
    const root = parseXML(text, name)
    if (root.name !== 'lensdatabase') throw new LensfunDataError(`${name}: not a Lensfun database`)
    for (const element of root.children) {
      if (element.name === 'lens') {
        const part = convertLens(element, name, skipped)
        const key = JSON.stringify([part.maker, part.model])
        if (!lenses.has(key)) lenses.set(key, [])
        lenses.get(key).push(part)
      } else if (element.name === 'camera') {
        const camera = convertCamera(element, name)
        cameras.set(JSON.stringify([camera.maker, camera.model, camera.variant ?? null]), camera)
      } else if (element.name === 'mount') {
        const mount = names(element, 'name').plain
        if (!mount) throw new LensfunDataError(`${name}: a mount with no name`)
        const compat = element.children.filter((c) => c.name === 'compat').map((c) => c.text)
        mounts.set(mount, [...new Set([...(mounts.get(mount) ?? []), ...compat])].sort(compare))
      }
    }
  }
  const merged = []
  for (const parts of lenses.values()) {
    if (parts.some((p) => p.sets.some((s) => s.distortion.length || s.tca.length || s.vignetting.length))) merged.push(mergeLenses(parts))
    else skipped['lens without calibration'] = (skipped['lens without calibration'] ?? 0) + 1
  }
  const byMaker = new Map()
  for (const lens of merged.sort((a, b) => caseless(a.model, b.model))) {
    if (!byMaker.has(lens.maker)) byMaker.set(lens.maker, [])
    byMaker.get(lens.maker).push(lens)
  }
  const makers = new Map(), entries = [], slugs = new Set()
  for (const maker of [...byMaker.keys()].sort(caseless)) {
    let slug = makerSlug(maker)
    for (let n = 2; slugs.has(slug); n++) slug = `${makerSlug(maker)}-${n}`
    slugs.add(slug)
    const file = `lenses/${slug}.json`
    makers.set(file, { format: FORMAT, maker, lenses: byMaker.get(maker) })
    entries.push({ maker, file, lenses: byMaker.get(maker).length })
  }
  const index = {
    format: FORMAT,
    source: { name: 'Lensfun', repository: REPOSITORY, commit, path: 'data/db' },
    licence: LICENCE,
    lenses: merged.length,
    cameras: cameras.size,
    skipped: Object.fromEntries(Object.entries(skipped).sort(([a], [b]) => compare(a, b))),
    makers: entries,
  }
  const cameraList = [...cameras.values()].sort((a, b) => caseless(a.maker, b.maker) || caseless(a.model, b.model) || compare(a.variant ?? '', b.variant ?? ''))
  const mountList = [...mounts.keys()].sort(caseless).map((name) => ({ name, compat: mounts.get(name) }))
  return { index, cameras: { format: FORMAT, cameras: cameraList, mounts: mountList }, makers }
}

/** The attribution notice shipped beside the data, with the licence's text when given. */
export function licenceNotice(commit, licenceText) {
  const notice = [
    'Lensfun lens database',
    '',
    LICENCE.attribution,
    '',
    `Source: ${REPOSITORY}, commit ${commit}, data/db.`,
    `Licence: ${LICENCE.name}, ${LICENCE.url}`,
    'The converted files (index.json, cameras.json, lenses/*.json) are an adaptation of that data and are',
    'shared under the same licence.',
    '',
  ].join('\n')
  return licenceText ? `${notice}\n${licenceText.trimEnd()}\n` : notice
}

const json = (value) => `${JSON.stringify(value)}\n`

/** Converts the database folder `db` into the empty or absent folder `out`. */
export function convertFolder({ db, out, commit, licence }) {
  const files = readdirSync(db)
    .filter((name) => name.endsWith('.xml'))
    .map((name) => ({ name, text: readFileSync(join(db, name), 'utf8') }))
  if (files.length === 0) throw new LensfunDataError(`${db}: no .xml files`)
  const { index, cameras, makers } = convertDatabase(files, { commit })
  mkdirSync(out, { recursive: true })
  if (readdirSync(out).length > 0) throw new LensfunDataError(`${out} is not empty`)
  mkdirSync(join(out, 'lenses'))
  writeFileSync(join(out, 'index.json'), json(index))
  writeFileSync(join(out, 'cameras.json'), json(cameras))
  for (const [file, content] of makers) writeFileSync(join(out, file), json(content))
  writeFileSync(join(out, 'LENSFUN-DATA-LICENSE.txt'), licenceNotice(commit, licence ? readFileSync(licence, 'utf8') : null))
  return index
}

function main(argv) {
  const options = {}
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i]?.replace(/^--/, '')
    if (!['db', 'out', 'commit', 'licence'].includes(flag) || argv[i + 1] === undefined) {
      throw new LensfunDataError('usage: convert.mjs --db LENSFUN/data/db --commit SHA --out DIR [--licence FILE]')
    }
    options[flag] = argv[i + 1]
  }
  if (!options.db || !options.out || !options.commit) throw new LensfunDataError('--db, --commit and --out are required')
  const index = convertFolder(options)
  const skipped = Object.entries(index.skipped).map(([what, n]) => `${n} ${what}`).join(', ')
  console.log(`${index.lenses} lenses of ${index.makers.length} makers, ${index.cameras} cameras${skipped ? `; skipped ${skipped}` : ''}`)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2))
  } catch (error) {
    if (!(error instanceof LensfunDataError)) throw error
    console.error(error.message)
    process.exit(1)
  }
}
