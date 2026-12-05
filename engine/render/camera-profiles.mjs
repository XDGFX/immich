// Immich fork: the camera profiles immich-render offers, read from its profiles folder (Adobe's
// Camera Raw folder, or one engine/scripts/select-profiles.mjs filled from it). Adobe Standard is
// a DCP per camera, matched by its UniqueCameraModel and ProfileName tags; Adobe Color is a look
// (a profile XMP) drawn over Adobe Standard (docs/research/camera-profiles.md). A profile is
// handed to the engine as one blob (engine/request/README.md, "The camera profile blob"), which
// ImmichCameraProfile.cpp reads on both hosts.
//
// Adobe's files are read only, never copied anywhere but a profiles folder, and every read is
// bounded: a hostile or truncated file is skipped or refused, after work bounded by its size.
import { open, readdir, readFile, lstat } from 'node:fs/promises'
import { join } from 'node:path'
import { inflateSync } from 'node:zlib'

export const ADOBE_STANDARD = 'Adobe Standard'
export const ADOBE_COLOR = 'Adobe Color'

export const LIMITS = Object.freeze({
  dcpBytes: 8 << 20,
  xmpBytes: 4 << 20,
  ifdEntries: 512,
  tableEntries: 1 << 20,
  tableBytes: 16 << 20,
  folderDepth: 8,
  folderEntries: 100_000,
  stringBytes: 256,
})

/** A profile file that cannot be read as one. */
export class ProfileFileError extends Error {
  constructor(message) {
    super(message)
    this.name = 'ProfileFileError'
  }
}

const TAG = {
  uniqueCameraModel: 0xc614,
  colorMatrix1: 0xc621,
  colorMatrix2: 0xc622,
  illuminant1: 0xc65a,
  illuminant2: 0xc65b,
  profileName: 0xc6f8,
  hueSatMapDims: 0xc6f9,
  hueSatMapData1: 0xc6fa,
  hueSatMapData2: 0xc6fb,
  forwardMatrix1: 0xc714,
  forwardMatrix2: 0xc715,
  lookTableDims: 0xc725,
  lookTableData: 0xc726,
  hueSatMapEncoding: 0xc7a3,
  lookTableEncoding: 0xc7a4,
  baselineExposureOffset: 0xc7a5,
}
const TYPE_SIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8 }

/** The IFD entries of a DCP's bytes (or of its first bytes, for a header read), by tag. */
function dcpEntries(bytes, fileLength = bytes.length) {
  if (bytes.length < 8) throw new ProfileFileError('too short for a DCP')
  const magic = bytes.toString('latin1', 0, 4)
  if (magic !== 'IIRC' && magic !== 'MMCR') throw new ProfileFileError('not a DCP (no IIRC or MMCR magic)')
  const little = magic === 'IIRC'
  const u16 = (at) => (little ? bytes.readUInt16LE(at) : bytes.readUInt16BE(at))
  const u32 = (at) => (little ? bytes.readUInt32LE(at) : bytes.readUInt32BE(at))
  const ifd = u32(4)
  if (ifd + 2 > bytes.length) throw new ProfileFileError('its IFD is outside the file')
  const count = u16(ifd)
  if (count > LIMITS.ifdEntries) throw new ProfileFileError('too many IFD entries')
  if (ifd + 2 + count * 12 > bytes.length) throw new ProfileFileError('its IFD is cut short')
  const entries = new Map()
  for (let i = 0; i < count; i++) {
    const at = ifd + 2 + i * 12
    const tag = u16(at), type = u16(at + 2), values = u32(at + 4)
    const size = TYPE_SIZE[type]
    if (!size) continue
    const length = size * values
    const offset = length <= 4 ? at + 8 : u32(at + 8)
    if (!Number.isSafeInteger(length) || offset + length > fileLength) throw new ProfileFileError(`tag ${tag.toString(16)} runs past the end`)
    entries.set(tag, { type, values, offset, length })
  }
  return { entries, little }
}

function reader(bytes, little) {
  const string = (entry) => {
    if (!entry || entry.type !== 2 || entry.length > LIMITS.stringBytes) throw new ProfileFileError('a text tag is missing or too long')
    return bytes.toString('latin1', entry.offset, entry.offset + entry.length).replace(/\0[\s\S]*$/, '').trim()
  }
  const numbers = (entry, count) => {
    if (!entry) return null
    if (count !== undefined && entry.values !== count) throw new ProfileFileError(`a tag has ${entry.values} values, not ${count}`)
    const out = new Array(entry.values)
    for (let i = 0; i < entry.values; i++) {
      const at = entry.offset + i * TYPE_SIZE[entry.type]
      switch (entry.type) {
        case 3: out[i] = little ? bytes.readUInt16LE(at) : bytes.readUInt16BE(at); break
        case 4: out[i] = little ? bytes.readUInt32LE(at) : bytes.readUInt32BE(at); break
        case 9: out[i] = little ? bytes.readInt32LE(at) : bytes.readInt32BE(at); break
        case 11: out[i] = little ? bytes.readFloatLE(at) : bytes.readFloatBE(at); break
        case 12: out[i] = little ? bytes.readDoubleLE(at) : bytes.readDoubleBE(at); break
        case 5:
        case 10: {
          const signed = entry.type === 10
          const read = (o) => (signed ? (little ? bytes.readInt32LE(o) : bytes.readInt32BE(o)) : little ? bytes.readUInt32LE(o) : bytes.readUInt32BE(o))
          const d = read(at + 4)
          out[i] = d === 0 ? NaN : read(at) / d
          break
        }
        default: throw new ProfileFileError('a numeric tag has a text type')
      }
      if (!Number.isFinite(out[i])) throw new ProfileFileError('a numeric tag is not finite')
    }
    return out
  }
  return { string, numbers }
}

/** What a DCP's header says it is: its camera and name. Throws ProfileFileError. */
export function dcpIdentity(bytes, fileLength = bytes.length) {
  const { entries, little } = dcpEntries(bytes, fileLength)
  const { string } = reader(bytes, little)
  const model = entries.get(TAG.uniqueCameraModel), name = entries.get(TAG.profileName)
  if (!model || !name) throw new ProfileFileError('no UniqueCameraModel or ProfileName')
  if (model.offset + model.length > bytes.length || name.offset + name.length > bytes.length)
    return { needs: Math.max(model.offset + model.length, name.offset + name.length) }
  return { cameraModel: string(model), profileName: string(name) }
}

function table(numbers, dimsEntry, dataEntries, encodingEntry) {
  const [hue, sat, val] = numbers(dimsEntry, 3)
  if (!(hue >= 1 && hue <= 360 && sat >= 2 && sat <= 256 && val >= 1 && val <= 256)) throw new ProfileFileError('table divisions out of range')
  const n = hue * sat * val
  if (n > LIMITS.tableEntries) throw new ProfileFileError('table too large')
  const data = dataEntries.map((entry) => entry && checkEntries(Float32Array.from(numbers(entry, n * 3))))
  const encoding = encodingEntry ? numbers(encodingEntry, 1)[0] : 0
  if (encoding !== 0 && encoding !== 1) throw new ProfileFileError('unknown table encoding')
  return { hue, sat, val, encoding, data }
}

/** The ranges ImmichCameraProfile.cpp accepts: a hue shift within a turn, scales 0 to 64. */
function checkEntries(data) {
  for (let i = 0; i < data.length; i += 3)
    if (!(Math.abs(data[i]) <= 360 && data[i + 1] >= 0 && data[i + 1] <= 64 && data[i + 2] >= 0 && data[i + 2] <= 64))
      throw new ProfileFileError('a table entry is out of range')
  return data
}

/** A DCP's colour: its matrices, illuminants and tables. Throws ProfileFileError. */
export function parseDCP(bytes) {
  if (bytes.length > LIMITS.dcpBytes) throw new ProfileFileError('too large for a DCP')
  const { entries, little } = dcpEntries(bytes)
  const { string, numbers } = reader(bytes, little)
  const get = (tag) => entries.get(tag)
  const profile = {
    cameraModel: string(get(TAG.uniqueCameraModel)),
    profileName: string(get(TAG.profileName)),
    colorMatrix1: numbers(get(TAG.colorMatrix1), 9),
    colorMatrix2: numbers(get(TAG.colorMatrix2), 9),
    forwardMatrix1: numbers(get(TAG.forwardMatrix1), 9),
    forwardMatrix2: numbers(get(TAG.forwardMatrix2), 9),
    illuminant1: get(TAG.illuminant1) ? numbers(get(TAG.illuminant1), 1)[0] : 0,
    illuminant2: get(TAG.illuminant2) ? numbers(get(TAG.illuminant2), 1)[0] : 0,
    baselineExposureOffset: get(TAG.baselineExposureOffset) ? numbers(get(TAG.baselineExposureOffset), 1)[0] : 0,
    hueSatMap: null,
    lookTable: null,
  }
  if (!profile.colorMatrix1) throw new ProfileFileError('no ColorMatrix1 (or not a three-colour camera)')
  if (get(TAG.hueSatMapDims) && get(TAG.hueSatMapData1))
    profile.hueSatMap = table(numbers, get(TAG.hueSatMapDims), [get(TAG.hueSatMapData1), get(TAG.hueSatMapData2)], get(TAG.hueSatMapEncoding))
  if (get(TAG.lookTableDims) && get(TAG.lookTableData))
    profile.lookTable = table(numbers, get(TAG.lookTableDims), [get(TAG.lookTableData)], get(TAG.lookTableEncoding))
  if (!(Math.abs(profile.baselineExposureOffset) <= 8)) throw new ProfileFileError('BaselineExposureOffset out of range')
  return profile
}

// Adobe's base-85 alphabet for big tables (dng_big_table.cpp).
const BASE85 = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ.-:+=^!/*?`\'|()[]{}@%$#'
const BASE85_VALUE = new Int16Array(128).fill(-1)
for (let i = 0; i < BASE85.length; i++) BASE85_VALUE[BASE85.charCodeAt(i)] = i

/** A dng_big_table's text: its bytes, inflated. Throws ProfileFileError. */
export function decodeBigTable(text) {
  const clean = text.replace(/\s+/g, '')
  if (clean.length > LIMITS.tableBytes * 2) throw new ProfileFileError('big table text too long')
  const bytes = Buffer.alloc(Math.floor((clean.length * 4) / 5) + 4)
  let length = 0
  for (let i = 0; i < clean.length; i += 5) {
    const group = clean.slice(i, i + 5)
    if (group.length === 1) throw new ProfileFileError('big table text has a stray character')
    let value = 0
    for (let k = group.length - 1; k >= 0; k--) {
      const code = group.charCodeAt(k)
      const digit = code < 128 ? BASE85_VALUE[code] : -1
      if (digit < 0) throw new ProfileFileError('big table text has a character outside its alphabet')
      value = value * 85 + digit
    }
    if (value > 0xffffffff) throw new ProfileFileError('big table text overflows')
    for (let k = 0; k < group.length - 1; k++) bytes[length++] = (value / 2 ** (8 * k)) & 255
  }
  if (length < 5) throw new ProfileFileError('big table too short')
  const inflated = bytes.readUInt32LE(0)
  if (inflated > LIMITS.tableBytes) throw new ProfileFileError('big table too large')
  let raw
  try {
    raw = inflateSync(bytes.subarray(4, length), { maxOutputLength: LIMITS.tableBytes })
  } catch {
    throw new ProfileFileError('big table does not inflate')
  }
  if (raw.length !== inflated) throw new ProfileFileError('big table inflates to another length')
  return raw
}

/** A dng_look_table stream (type 0, version 1 or 2): its table. Throws ProfileFileError. */
export function parseLookTable(raw) {
  if (raw.length < 24) throw new ProfileFileError('look table too short')
  const [type, version, hue, sat, val] = [0, 4, 8, 12, 16].map((at) => raw.readUInt32LE(at))
  if (type !== 0) throw new ProfileFileError('not a look table')
  if (version !== 1 && version !== 2) throw new ProfileFileError('a look table of an unknown version')
  if (!(hue >= 1 && hue <= 360 && sat >= 2 && sat <= 256 && val >= 1 && val <= 256)) throw new ProfileFileError('look table divisions out of range')
  const n = hue * sat * val
  if (n > LIMITS.tableEntries) throw new ProfileFileError('look table too large')
  const end = 20 + n * 12
  if (raw.length < end + 4) throw new ProfileFileError('look table cut short')
  const data = new Float32Array(n * 3)
  for (let i = 0; i < n * 3; i++) data[i] = raw.readFloatLE(20 + i * 4)
  checkEntries(data)
  const encoding = raw.readUInt32LE(end)
  if (encoding !== 0 && encoding !== 1) throw new ProfileFileError('unknown look table encoding')
  let at = end + 4
  if (version === 2) {
    if (raw.length < at + 16) throw new ProfileFileError('look table cut short')
    at += 16 // its minimum and maximum amount, for creative looks' Amount slider
  }
  if (raw.length !== at && raw.length !== at + 4) throw new ProfileFileError('look table has bytes after its end')
  return { hue, sat, val, encoding, data: [data] }
}

const attribute = (text, name) => text.match(new RegExp(`\\b${name}="([^"]*)"`))?.[1]

/** A look profile XMP: its name, base profile, camera restriction and LookTable. Throws ProfileFileError. */
export function parseLookXMP(text) {
  if (text.length > LIMITS.xmpBytes) throw new ProfileFileError('too large for a look')
  if (attribute(text, 'crs:PresetType') !== 'Look') throw new ProfileFileError('not a look')
  const name = text.match(/<crs:Name>\s*<rdf:Alt>\s*<rdf:li[^>]*>([^<]*)<\/rdf:li>/)?.[1] ?? attribute(text, 'crs:Name')
  const cameraProfile = attribute(text, 'crs:CameraProfile')
  const fingerprint = attribute(text, 'crs:LookTable')
  if (!name || !cameraProfile || !fingerprint || !/^[0-9A-F]{32}$/.test(fingerprint)) throw new ProfileFileError('a look without a name, base profile or LookTable')
  const encoded = attribute(text, `crs:Table_${fingerprint}`)
  if (!encoded) throw new ProfileFileError('the look has no table for its LookTable')
  return {
    name,
    cameraProfile,
    cameraModelRestriction: attribute(text, 'crs:CameraModelRestriction') ?? '',
    lookTable: parseLookTable(decodeBigTable(encoded)),
  }
}

/** A calibration illuminant's correlated colour temperature (EXIF LightSource), 0 when none. */
export function illuminantKelvin(code) {
  return (
    {
      1: 5500, 2: 4150, 3: 2850, 4: 5500, 9: 5500, 10: 6500, 11: 7500, 12: 6430, 13: 5000, 14: 4150, 15: 3450,
      16: 2940, 17: 2856, 18: 4874, 19: 6774, 20: 5503, 21: 6504, 22: 7504, 23: 5003, 24: 3200,
    }[code] ?? 0
  )
}

const BLOB_VERSION = 1
const ENCODE_SAMPLES = 4097
const srgbEncode = (x) => (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055)
const srgbDecode = (x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)

/**
 * The blob for a DCP and, for a look such as Adobe Color, the look drawn over it: the DCP's
 * matrices, its HueSatMap, its BaselineExposureOffset, its LookTable, then the look's LookTable.
 * Little-endian; layout in engine/request/README.md.
 */
export function profileBlob(dcp, look = null) {
  let k1 = illuminantKelvin(dcp.illuminant1), k2 = illuminantKelvin(dcp.illuminant2)
  if (!dcp.colorMatrix2 || !k2) k2 = k1
  if (!k1) k1 = k2 || 6504
  if (!k2) k2 = k1
  const cm2 = dcp.colorMatrix2 && k2 !== k1 ? dcp.colorMatrix2 : dcp.colorMatrix1
  const fm1 = dcp.forwardMatrix1 ?? dcp.forwardMatrix2 ?? null
  const fm2 = (k2 !== k1 && dcp.forwardMatrix2) || fm1
  // What ImmichCameraProfile.cpp parse() refuses, refused here, so a profile is offered only if it
  // will render: finite matrices, invertible colour matrices, and forward matrices either absent or
  // both invertible.
  for (const matrix of [dcp.colorMatrix1, cm2, fm1, fm2])
    if (matrix && !matrix.every((v) => Number.isFinite(v) && Math.abs(v) <= 1e6)) throw new ProfileFileError('a matrix is out of range')
  if (!invertible(dcp.colorMatrix1) || !invertible(cm2)) throw new ProfileFileError('a colour matrix is singular')
  if (fm1 && (!invertible(fm1) || !invertible(fm2))) throw new ProfileFileError('a forward matrix is singular')
  const steps = []
  if (dcp.hueSatMap) steps.push({ kind: 0, table: dcp.hueSatMap })
  if (dcp.baselineExposureOffset) steps.push({ kind: 2, factor: 2 ** dcp.baselineExposureOffset })
  if (dcp.lookTable) steps.push({ kind: 1, table: dcp.lookTable })
  if (look) steps.push({ kind: 1, table: look.lookTable })
  const srgb = steps.some((step) => step.table?.encoding === 1)
  const parts = []
  const header = Buffer.alloc(12 + 16 + 4 * 9 * 8)
  header.write('IMCP', 0, 'latin1')
  header.writeUInt32LE(BLOB_VERSION, 4)
  header.writeUInt32LE(0, 8)
  header.writeDoubleLE(k1, 12)
  header.writeDoubleLE(k2, 20)
  ;[dcp.colorMatrix1, cm2, fm1, fm2].forEach((matrix, m) =>
    (matrix ?? new Array(9).fill(0)).forEach((v, i) => header.writeDoubleLE(v, 28 + (m * 9 + i) * 8)),
  )
  parts.push(header)
  const u32 = (v) => {
    const b = Buffer.alloc(4)
    b.writeUInt32LE(v)
    return b
  }
  const floats = (array) => Buffer.from(Float32Array.from(array).buffer)
  parts.push(u32(steps.length))
  for (const step of steps) {
    parts.push(u32(step.kind))
    if (step.kind === 2) {
      parts.push(floats([step.factor]))
      continue
    }
    const { hue, sat, val, encoding, data } = step.table
    parts.push(u32(hue), u32(sat), u32(val), u32(encoding), floats(data[0]))
    if (step.kind === 0) parts.push(floats(data[1] ?? data[0]))
  }
  if (srgb) {
    const samples = Array.from({ length: ENCODE_SAMPLES }, (_, i) => i / (ENCODE_SAMPLES - 1))
    parts.push(u32(ENCODE_SAMPLES), floats(samples.map(srgbEncode)), floats(samples.map(srgbDecode)))
  } else {
    parts.push(u32(0))
  }
  return Buffer.concat(parts)
}

/** Whether a 3×3 matrix has an inverse, by the determinant test ImmichCameraProfile.cpp uses. */
function invertible([a, b, c, d, e, f, g, h, i]) {
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g)
  return Number.isFinite(det) && Math.abs(det) >= 1e-12
}

/** Reads `length` bytes at `position` of an open file, or fewer at its end. */
async function readAt(handle, position, length) {
  const buffer = Buffer.alloc(length)
  const { bytesRead } = await handle.read(buffer, 0, length, position)
  return buffer.subarray(0, bytesRead)
}

/** A DCP's identity from at most three small reads, or null for a file that is not one. */
async function readIdentity(path, size) {
  if (size > LIMITS.dcpBytes) return null
  const handle = await open(path, 'r')
  try {
    let head = await readAt(handle, 0, Math.min(size, 64 << 10))
    for (let attempt = 0; attempt < 2; attempt++) {
      const identity = dcpIdentity(head, size)
      if (!identity.needs) return identity
      head = await readAt(handle, 0, Math.min(size, identity.needs))
    }
    return null
  } catch (error) {
    if (error instanceof ProfileFileError) return null
    throw error
  } finally {
    await handle.close()
  }
}

/**
 * The profiles in a folder. `available(cameraModel)` lists the profile names usable for a camera
 * (each file parsed in full the first time it is offered); `blob(cameraModel, name)` is the blob,
 * or null. The folder is scanned on first use and again when the scan is older than `maxAgeMs`.
 * No folder, or nothing in it, means no profiles.
 */
export function createProfileStore(folder, { maxAgeMs = 5 * 60 * 1000, now = () => Date.now() } = {}) {
  let scan = null
  const parsed = new Map() // path -> Promise<parsed file | null>

  async function walk() {
    const dcps = new Map() // cameraModel -> Map(profileName -> [paths])
    const looks = []
    let seen = 0
    async function visit(dir, depth) {
      if (depth > LIMITS.folderDepth) return
      let names
      try {
        names = await readdir(dir)
      } catch {
        return
      }
      for (const name of names.sort()) {
        if (++seen > LIMITS.folderEntries) return
        const path = join(dir, name)
        let stat
        try {
          stat = await lstat(path) // a link is not followed out of the folder
        } catch {
          continue
        }
        if (stat.isDirectory()) await visit(path, depth + 1)
        else if (stat.isFile() && /\.dcp$/i.test(name)) {
          const identity = await readIdentity(path, stat.size).catch(() => null)
          if (!identity) continue
          const byName = dcps.get(identity.cameraModel) ?? new Map()
          byName.set(identity.profileName, [...(byName.get(identity.profileName) ?? []), path])
          dcps.set(identity.cameraModel, byName)
        } else if (stat.isFile() && /\.xmp$/i.test(name) && stat.size <= LIMITS.xmpBytes) {
          // Looks are few; a cheap test before parsing keeps presets and sidecars out.
          const text = await readFile(path, 'latin1').catch(() => '')
          if (attribute(text, 'crs:PresetType') === 'Look' && text.includes(ADOBE_COLOR)) looks.push(path)
        }
      }
    }
    await visit(folder, 0)
    return { at: now(), dcps, looks }
  }

  async function current() {
    if (!scan || now() - (await scan).at > maxAgeMs) {
      scan = walk()
      parsed.clear()
    }
    return scan
  }

  function parseOnce(path, parse) {
    if (!parsed.has(path))
      parsed.set(
        path,
        readFile(path).then(
          (bytes) => {
            try {
              return parse(bytes)
            } catch (error) {
              if (error instanceof ProfileFileError) return null
              throw error
            }
          },
          () => null,
        ),
      )
    return parsed.get(path)
  }

  async function adobeStandard(cameraModel) {
    const { dcps } = await current()
    for (const path of dcps.get(cameraModel)?.get(ADOBE_STANDARD) ?? []) {
      const dcp = await parseOnce(path, parseDCP)
      if (dcp && dcp.cameraModel === cameraModel && dcp.profileName === ADOBE_STANDARD) return { ...dcp, path }
    }
    return null
  }

  async function adobeColor(cameraModel) {
    const { looks } = await current()
    for (const path of looks) {
      const look = await parseOnce(path, (bytes) => parseLookXMP(bytes.toString('latin1')))
      if (
        look?.name === ADOBE_COLOR &&
        look.cameraProfile === ADOBE_STANDARD &&
        (look.cameraModelRestriction === '' || look.cameraModelRestriction === cameraModel)
      )
        return { ...look, path }
    }
    return null
  }

  async function sources(cameraModel, name) {
    if (typeof cameraModel !== 'string' || !cameraModel) return null
    const base = await adobeStandard(cameraModel)
    if (!base) return null
    if (name === ADOBE_STANDARD) return { dcp: base, look: null }
    if (name === ADOBE_COLOR) {
      const look = await adobeColor(cameraModel)
      return look ? { dcp: base, look } : null
    }
    return null
  }

  return {
    async available(cameraModel) {
      const names = []
      for (const name of [ADOBE_STANDARD, ADOBE_COLOR]) if (await this.blob(cameraModel, name)) names.push(name)
      return names
    },
    /** The files a profile is made from (the DCP, and the look for Adobe Color), or null. */
    async files(cameraModel, name) {
      const found = await sources(cameraModel, name)
      return found && [found.dcp.path, ...(found.look ? [found.look.path] : [])]
    },
    /** The blob, or null when there is none or its files make one the engine would refuse. */
    async blob(cameraModel, name) {
      const found = await sources(cameraModel, name)
      if (!found) return null
      try {
        return profileBlob(found.dcp, found.look)
      } catch (error) {
        if (error instanceof ProfileFileError) return null
        throw error
      }
    },
  }
}
