// Immich fork: the Adobe lens profiles (.lcp) immich-render offers, read from its profiles folder
// (Adobe's Camera Raw folder, or one engine/scripts/select-profiles.mjs filled from it). A profile
// is found by its MD5 digest (Lightroom's crs:LensProfileDigest) or file name, and handed to the
// browser as our own blob of its numbers (engine/request/lens-adobe.mjs), never as the file.
//
// Adobe's files are read only, never copied anywhere but a profiles folder, and every read is
// bounded: a hostile or truncated file is skipped or refused, after work bounded by its size.
import { createHash } from 'node:crypto'
import { lstat, readdir, readFile } from 'node:fs/promises'
import { basename, join, relative, sep } from 'node:path'
import { LENS_LIMITS, LensProfileError, apexToFNumber, lensProfileBlob as blobOf } from '../request/lens-adobe.mjs'

export { LensProfileError, lensProfileBlob, readLensProfileBlob, adobeModel } from '../request/lens-adobe.mjs'

export const LENS_FILE_LIMITS = Object.freeze({
  lcpBytes: 16 << 20,
  xmlDepth: 64,
  xmlElements: 1 << 20,
  identityBytes: 64 << 10,
  folderDepth: 8,
  folderEntries: 100_000,
})

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const unescape = (text) =>
  text.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (whole, name) => {
    if (name[0] !== '#') return ENTITIES[name] ?? whole
    const code = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10)
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole
  })

/** XML as a tree of { name, attributes, children, text }; enough of XML for XMP. Throws LensProfileError. */
function parseXML(text) {
  const root = { name: '', attributes: {}, children: [], text: '' }
  const stack = [root]
  let count = 0
  const tag = /<(\/?)([A-Za-z_][\w.:-]*)((?:\s+[\w.:-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<!DOCTYPE[^>]*>/g
  let at = 0
  for (let match; (match = tag.exec(text)); ) {
    const between = text.slice(at, match.index)
    if (between.includes('<')) throw new LensProfileError('not well-formed XML')
    stack[stack.length - 1].text += unescape(between)
    at = tag.lastIndex
    if (match[5] !== undefined) stack[stack.length - 1].text += match[5]
    if (!match[2]) continue
    const [, closing, name, attributeText, selfClosing] = match
    if (closing) {
      if (stack.length < 2 || stack[stack.length - 1].name !== name) throw new LensProfileError(`</${name}> closes nothing open`)
      stack.pop()
      continue
    }
    if (++count > LENS_FILE_LIMITS.xmlElements) throw new LensProfileError('too many XML elements')
    const attributes = {}
    for (const [, key, quoted] of attributeText.matchAll(/([\w.:-]+)\s*=\s*("[^"]*"|'[^']*')/g)) attributes[key] = unescape(quoted.slice(1, -1))
    const element = { name, attributes, children: [], text: '' }
    stack[stack.length - 1].children.push(element)
    if (!selfClosing) {
      if (stack.length > LENS_FILE_LIMITS.xmlDepth) throw new LensProfileError('XML nested too deeply')
      stack.push(element)
    }
  }
  if (stack.length !== 1 || text.slice(at).includes('<')) throw new LensProfileError('XML cut short')
  return root
}

const ARRAYS = new Set(['rdf:Seq', 'rdf:Bag', 'rdf:Alt'])
const IGNORED = (key) => key.startsWith('xmlns') || key.startsWith('rdf:') || key.startsWith('x:') || key.startsWith('xml:')

/**
 * An XMP property's value: its text, an array (rdf:Seq, Bag or Alt), or a struct as a Map. XMP
 * writes a struct three ways (attributes, an rdf:Description, or rdf:parseType="Resource" with
 * child elements), and they mix; all read the same.
 */
function value(element) {
  const array = element.children.find((child) => ARRAYS.has(child.name))
  if (array) return array.children.filter((li) => li.name === 'rdf:li').map(value)
  const fields = new Map()
  const collect = (node) => {
    for (const [key, v] of Object.entries(node.attributes)) if (!IGNORED(key)) fields.set(key, v)
    for (const child of node.children) {
      if (child.name === 'rdf:Description') collect(child)
      else if (!IGNORED(child.name)) fields.set(child.name, value(child))
    }
  }
  collect(element)
  return fields.size || element.attributes['rdf:parseType'] === 'Resource' ? fields : element.text.trim()
}

function find(node, name) {
  if (node.name === name) return node
  for (const child of node.children) {
    const found = find(child, name)
    if (found) return found
  }
  return null
}

const ST = 'stCamera:'

function reader(fields, what) {
  const text = (name) => {
    const v = fields.get(ST + name)
    if (v === undefined) return null
    if (typeof v !== 'string') throw new LensProfileError(`${what} ${name} is not text`)
    return v.trim()
  }
  const num = (name, { min = -Infinity, max = Infinity } = {}) => {
    const v = text(name)
    if (v === null || v === '') return null
    const n = Number(v)
    if (!Number.isFinite(n) || n < min || n > max) throw new LensProfileError(`${what} ${name} is not a number in range`)
    return n
  }
  const struct = (name) => {
    const v = fields.get(ST + name)
    if (v === undefined) return null
    if (!(v instanceof Map)) throw new LensProfileError(`${what} ${name} is not a struct`)
    return v
  }
  const list = (name) => {
    const v = fields.get(ST + name)
    if (v === undefined) return []
    return (Array.isArray(v) ? v : [v]).filter((item) => typeof item === 'string' && item)
  }
  return { text, num, struct, list }
}

/** One geometric model of a calibration. Tangential terms are not read: a radial model cannot use them. */
function model(fields, what, { scale = false, vignette = false } = {}) {
  const { num } = reader(fields, what)
  const k = { min: -LENS_LIMITS.coefficient, max: LENS_LIMITS.coefficient }
  const f = { min: 1e-6, max: LENS_LIMITS.normalisedFocalLength }
  const out = {
    focalLengthX: num('FocalLengthX', f),
    focalLengthY: num('FocalLengthY', f),
    centre: [num('ImageXCenter', { min: -1, max: 2 }) ?? 0.5, num('ImageYCenter', { min: -1, max: 2 }) ?? 0.5],
  }
  if (vignette) out.params = [1, 2, 3].map((i) => num(`VignetteModelParam${i}`, k) ?? 0)
  else out.radial = [1, 2, 3].map((i) => num(`RadialDistortParam${i}`, k) ?? 0)
  if (scale) out.scale = num('ScaleFactor', { min: 0.5, max: 2 }) ?? 1
  return out
}

function entry(fields, i) {
  const what = `calibration ${i + 1}`
  if (!(fields instanceof Map)) throw new LensProfileError(`${what} is not a struct`)
  const { num, struct } = reader(fields, what)
  if (struct('FisheyeModel')) throw new LensProfileError('a fisheye profile (FisheyeModel), which the engine does not correct')
  const perspective = struct('PerspectiveModel')
  if (!perspective) throw new LensProfileError(`${what} has no PerspectiveModel`)
  const av = num('ApertureValue', { min: -2, max: 30 })
  // Some files write infinity as "inf"; a calibration's null distance is at infinity.
  const atInfinity = /^\+?inf(inity)?$/i.test(reader(fields, what).text('FocusDistance') ?? '')
  const out = {
    focalLength: num('FocalLength', { min: 1e-3, max: LENS_LIMITS.focalLengthMm }),
    aperture: av === null ? null : apexToFNumber(av),
    distance: atInfinity ? null : num('FocusDistance', { min: 0, max: LENS_LIMITS.distance }),
    sensorFormatFactor: num('SensorFormatFactor', { min: 1e-3, max: 1e3 }),
    perspective: model(perspective, `${what} PerspectiveModel`),
  }
  // The colour and vignette models sit inside the PerspectiveModel; older files put them beside it.
  const inner = (name) => reader(perspective, what).struct(name) ?? struct(name)
  const green = inner('ChromaticGreenModel'), redGreen = inner('ChromaticRedGreenModel'), blueGreen = inner('ChromaticBlueGreenModel')
  const vignette = inner('VignetteModel')
  if (green) out.chromaticGreen = model(green, `${what} ChromaticGreenModel`)
  if (redGreen) out.chromaticRedGreen = model(redGreen, `${what} ChromaticRedGreenModel`, { scale: true })
  if (blueGreen) out.chromaticBlueGreen = model(blueGreen, `${what} ChromaticBlueGreenModel`, { scale: true })
  if (vignette) out.vignette = model(vignette, `${what} VignetteModel`, { vignette: true })
  return out
}

/**
 * An `.lcp` file's text: { profileName, make (the lens's maker: `options.make`, which the store
 * takes from the folder; Adobe's file names none), model (the lens), lensNames (every name Adobe
 * gives it), cameraMake, cameraModel, cameraRawProfile, entries }. Each entry is one calibration:
 * { focalLength (mm), aperture (f-number, from ApertureValue's APEX), distance (m), sensorFormatFactor,
 * perspective, chromaticGreen?, chromaticRedGreen?, chromaticBlueGreen?, vignette? }, a value null
 * where the file has none. Throws LensProfileError.
 */
export function parseLCP(text, { make = null } = {}) {
  if (typeof text !== 'string') text = Buffer.from(text).toString('utf8')
  if (text.length > LENS_FILE_LIMITS.lcpBytes) throw new LensProfileError('too large for a lens profile')
  const profiles = find(parseXML(text), 'photoshop:CameraProfiles')
  if (!profiles) throw new LensProfileError('not a lens profile (no photoshop:CameraProfiles)')
  const items = value(profiles)
  if (!Array.isArray(items) || !items.length) throw new LensProfileError('a lens profile without calibrations')
  const entries = items.map(entry)
  const first = reader(items[0], 'calibration 1')
  const lens = first.text('Lens') || first.text('LensPrettyName')
  if (!lens) throw new LensProfileError('a lens profile that names no lens')
  return {
    profileName: first.text('ProfileName') ?? lens,
    make,
    model: lens,
    lensNames: [...new Set([lens, first.text('LensPrettyName'), ...first.list('AlternateLensNames')].filter(Boolean))],
    cameraMake: first.text('Make'),
    cameraModel: first.text('Model') ?? first.text('UniqueCameraModel'),
    cameraRawProfile: first.text('CameraRawProfile') === 'True',
    entries,
  }
}

/**
 * What a profile says it is, from the text before its first calibration's model, for listing
 * every file without parsing it: { profileName, model, lensNames, cameraMake, cameraModel,
 * cameraRawProfile }, or null for a file that is not a lens profile or is a fisheye's, which the
 * engine does not correct.
 */
export function lcpIdentity(text) {
  const head = text.slice(0, LENS_FILE_LIMITS.identityBytes)
  if (!head.includes('photoshop:CameraProfiles')) return null
  const end = head.search(/<stCamera:(Perspective|Fisheye)Model/)
  if (head.startsWith('<stCamera:FisheyeModel', end)) return null
  const part = end === -1 ? head : head.slice(0, end)
  const field = (name) => {
    const m = part.match(new RegExp(`stCamera:${name}="([^"]*)"`)) ?? part.match(new RegExp(`<stCamera:${name}>([^<]*)</stCamera:${name}>`))
    return m ? unescape(m[1]).trim() : null
  }
  const lens = field('Lens') || field('LensPrettyName')
  if (!lens) return null
  const alternates = part.match(/<stCamera:AlternateLensNames>([\s\S]*?)<\/stCamera:AlternateLensNames>/)?.[1] ?? ''
  const names = [...alternates.matchAll(/<rdf:li>([^<]*)<\/rdf:li>/g)].map((m) => unescape(m[1]).trim())
  return {
    profileName: field('ProfileName') ?? lens,
    model: lens,
    lensNames: [...new Set([lens, field('LensPrettyName'), ...names].filter(Boolean))],
    cameraMake: field('Make'),
    cameraModel: field('Model') ?? field('UniqueCameraModel'),
    cameraRawProfile: field('CameraRawProfile') === 'True',
  }
}

/** Lightroom's crs:LensProfileDigest of a file's bytes: its MD5 in upper-case hex. */
export const lcpDigest = (bytes) => createHash('md5').update(bytes).digest('hex').toUpperCase()

// Names compared as words: case, punctuation and "18.0-55.0 mm" against "18-55mm" aside.
const words = (text) =>
  ` ${String(text ?? '')
    .toLowerCase()
    .replace(/(\d)\.0\b/g, '$1')
    .replace(/(\d)\s+mm\b/g, '$1mm')
    .replace(/f\/(?=\d)/g, 'f')
    .replace(/[\s_(),/\-]+/g, ' ')
    .trim()} `

/** Whether a lens as the original records it is one a profile names. */
export const sameLens = (lensModel, lensNames) => Boolean(lensModel) && lensNames.some((name) => words(name) === words(lensModel))

/** Whether a profile's camera (Adobe's Make and Model) is the original's (EXIF Make and Model). */
export function sameCameraName(profileMake, profileModel, make, model) {
  if (!profileModel || !model) return false
  const maker = words(make).trim().split(' ')[0]
  const strip = (text) => words(text).replace(` ${maker} `, ' ').trim()
  return strip(profileModel) === strip(model) && (!profileMake || !make || words(profileMake).includes(` ${maker} `))
}

/** The lens's maker as Adobe's folders give it: the folder under `1.0`, else the first under the root. */
function makerOf(root, path) {
  const parts = relative(root, path).split(sep).slice(0, -1)
  const at = parts.lastIndexOf('1.0')
  return parts[at + 1] ?? null
}

/**
 * The lens profiles in a folder, scanned on first use and again when the scan is older than
 * `maxAgeMs` (a file's digest kept while its size and time are unchanged). No folder, or nothing
 * in it, means no profiles.
 */
export function createLensProfileStore(folder, { maxAgeMs = 5 * 60 * 1000, now = () => Date.now() } = {}) {
  let scan = null
  const digests = new Map() // path -> { size, mtimeMs, digest, identity }
  const parsed = new Map() // path -> Promise<parsed | null>

  async function walk() {
    const profiles = []
    let seen = 0
    async function visit(dir, depth) {
      if (depth > LENS_FILE_LIMITS.folderDepth) return
      let names
      try {
        names = await readdir(dir)
      } catch {
        return
      }
      for (const name of names.sort()) {
        if (++seen > LENS_FILE_LIMITS.folderEntries) return
        const path = join(dir, name)
        let stat
        try {
          stat = await lstat(path) // a link is not followed out of the folder
        } catch {
          continue
        }
        if (stat.isDirectory()) await visit(path, depth + 1)
        else if (stat.isFile() && /\.lcp$/i.test(name) && stat.size <= LENS_FILE_LIMITS.lcpBytes) {
          let known = digests.get(path)
          if (!known || known.size !== stat.size || known.mtimeMs !== stat.mtimeMs) {
            const bytes = await readFile(path).catch(() => null)
            if (!bytes) continue
            known = { size: stat.size, mtimeMs: stat.mtimeMs, digest: lcpDigest(bytes), identity: lcpIdentity(bytes.toString('utf8')) }
            digests.set(path, known)
            parsed.delete(path)
          }
          if (known.identity) profiles.push({ path, file: name, digest: known.digest, maker: makerOf(folder, path), ...known.identity })
        }
      }
    }
    await visit(folder, 0)
    return { at: now(), profiles }
  }

  async function current() {
    if (!scan || now() - (await scan).at > maxAgeMs) scan = walk()
    return (await scan).profiles
  }

  function parseOnce(profile) {
    if (!parsed.has(profile.path))
      parsed.set(
        profile.path,
        readFile(profile.path).then(
          (bytes) => {
            // A file changed since the scan is not the profile its digest named.
            if (lcpDigest(bytes) !== profile.digest) return null
            try {
              return parseLCP(bytes.toString('utf8'), { make: profile.maker })
            } catch (error) {
              if (error instanceof LensProfileError) return null
              throw error
            }
          },
          () => null,
        ),
      )
    return parsed.get(profile.path)
  }

  return {
    /** Every profile: { path, file, digest, maker, profileName, model, lensNames, cameraMake, cameraModel, cameraRawProfile }. */
    list: current,
    /**
     * The profile `GET /lens-profile` or a request's `lens.profile` names: by digest
     * (case-insensitive) when one is given and found, else by file name (the base name; the first
     * in path order when several folders hold one). Null when neither finds one.
     */
    async find({ file = null, digest = null } = {}) {
      const profiles = await current()
      const byDigest = digest ? profiles.find((p) => p.digest === String(digest).toUpperCase()) : null
      return byDigest ?? (file ? (profiles.find((p) => p.file === basename(String(file))) ?? null) : null)
    },
    /** A found profile's parse (parseLCP), or null when it no longer reads as one. */
    parse: parseOnce,
    /** The blob for `{ file, digest }`, or null when there is none or its file cannot be used. */
    async blob(which) {
      const profile = await this.find(which)
      const lcp = profile && (await parseOnce(profile))
      if (!lcp) return null
      try {
        return Buffer.from(blobOf(lcp))
      } catch (error) {
        if (error instanceof LensProfileError) return null
        throw error
      }
    },
    /**
     * `GET /original`'s `lens.adobe`: every profile as { name, file, digest, maker, model,
     * matches }. A profile matches when it names the original's lens (sameLens), it is for raw
     * files when the original is raw and for rendered ones when not, and it was made with this
     * camera; when no such profile was made with this camera, every one for the lens with the
     * right kind matches, as Lightroom offers a lens's profile made on another body. Matching
     * profiles come first, then the others for the lens, then the rest, each by name and file.
     */
    async matching({ cameraMake = null, cameraModel = null, lensModel = null, raw = null } = {}) {
      const profiles = await current()
      const fits = profiles.map((p) => {
        const lens = sameLens(lensModel, p.lensNames)
        const kind = lens && (typeof raw !== 'boolean' || p.cameraRawProfile === raw)
        return { p, lens, kind, camera: kind && sameCameraName(p.cameraMake, p.cameraModel, cameraMake, cameraModel) }
      })
      const anyCamera = fits.some((f) => f.camera)
      const rank = (f) => (f.kind && (f.camera || !anyCamera) ? 0 : f.lens ? 1 : 2)
      return fits
        .sort((a, b) => rank(a) - rank(b) || a.p.profileName.localeCompare(b.p.profileName) || a.p.path.localeCompare(b.p.path))
        .map((f) => ({ name: f.p.profileName, file: f.p.file, digest: f.p.digest, maker: f.p.maker, model: f.p.model, matches: rank(f) === 0 }))
    },
  }
}
