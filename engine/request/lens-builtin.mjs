// Immich fork: what an original's own file says of its lens (README.md, "Version 4: geometry"): its
// EXIF lens fields, its orientation, and built-in correction data (a Panasonic RW2's tag 0x0119, a
// DNG's WarpRectilinear and FixVignetteRadial in OpcodeList3), read from the file's bytes. Plain
// JavaScript with no Node APIs, so the browser (from the opened file) and immich-render (from the
// original on disk) read the same numbers.
import { dngWarpModel, rw2CorrectsDistortion, rw2DistortionModel } from './lens-model.mjs'

const TAG = {
  subIFDs: 330, exif: 34665, orientation: 274, make: 271, model: 272, newSubfileType: 254,
  imageWidth: 256, imageLength: 257, activeArea: 50829, defaultCropOrigin: 50719, defaultCropSize: 50720,
  opcodeList3: 51022, focalLength: 37386, fNumber: 33437, subjectDistance: 37382, lensMake: 42035,
  lensModel: 42036, panasonicDistortion: 0x0119, panasonicJpgFromRaw: 0x002e,
}
const SIZES = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 13: 4 }

/** A TIFF-structured file (TIFF, DNG, NEF, CR2, or a RW2 with its own magic) at `base` of `bytes`. */
function tiff(bytes, base = 0) {
  if (bytes.length < base + 8) return null
  const order = String.fromCharCode(bytes[base], bytes[base + 1])
  if (order !== 'II' && order !== 'MM') return null
  const view = new DataView(bytes.buffer, bytes.byteOffset + base, bytes.length - base)
  const little = order === 'II'
  const inside = (at, size) => at >= 0 && at + size <= view.byteLength
  const u16 = (at) => (inside(at, 2) ? view.getUint16(at, little) : 0)
  const u32 = (at) => (inside(at, 4) ? view.getUint32(at, little) : 0)
  /** The entries of the IFD at `ifd`, as { tag, type, count, at } (`at`: where the value starts). */
  const entries = (ifd) => {
    const count = u16(ifd), list = []
    if (!ifd || !inside(ifd, 2 + count * 12)) return list
    for (let i = 0; i < count; i++) {
      const e = ifd + 2 + i * 12, type = u16(e + 2), n = u32(e + 4), size = n * (SIZES[type] ?? 1)
      const at = size <= 4 ? e + 8 : u32(e + 8)
      if (inside(at, size)) list.push({ tag: u16(e), type, count: n, at })
    }
    return list
  }
  const number = (e, i = 0) =>
    e.type === 3 ? u16(e.at + 2 * i)
      : e.type === 8 ? view.getInt16(e.at + 2 * i, little)
      : e.type === 4 ? u32(e.at + 4 * i)
      : e.type === 9 ? view.getInt32(e.at + 4 * i, little)
      : e.type === 5 ? u32(e.at + 8 * i) / (u32(e.at + 8 * i + 4) || 1)
      : e.type === 10 ? view.getInt32(e.at + 8 * i, little) / (view.getInt32(e.at + 8 * i + 4, little) || 1)
      : e.type === 11 ? view.getFloat32(e.at + 4 * i, little)
      : e.type === 12 ? view.getFloat64(e.at + 8 * i, little)
      : view.getUint8(e.at + i)
  const text = (e) => {
    let s = ''
    for (let i = 0; i < e.count; i++) {
      const c = view.getUint8(e.at + i)
      if (!c) break
      s += String.fromCharCode(c)
    }
    return s.trim()
  }
  const raw = (e) => new Uint8Array(view.buffer, view.byteOffset + e.at, e.count * (SIZES[e.type] ?? 1))
  /** Every IFD: IFD0, the chain after it, and sub-IFDs, each with its entries by tag. */
  const ifds = () => {
    const seen = new Set(), out = [], pending = [u32(4)]
    while (pending.length && out.length < 64) {
      const ifd = pending.shift()
      if (!ifd || seen.has(ifd)) continue
      seen.add(ifd)
      const list = entries(ifd), byTag = new Map(list.map((e) => [e.tag, e]))
      out.push(byTag)
      const sub = byTag.get(TAG.subIFDs)
      if (sub) for (let i = 0; i < sub.count; i++) pending.push(u32(sub.at + 4 * i))
      const exif = byTag.get(TAG.exif)
      if (exif) pending.push(u32(exif.at))
      pending.push(u32(ifd + 2 + u16(ifd) * 12))
    }
    return out
  }
  return { ifds, number, text, raw, little }
}

/** The WarpRectilinear and FixVignetteRadial of an opcode list (big-endian, DNG 1.7.1 ch. 7). */
function opcodes(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const found = {}
  if (bytes.length < 4) return found
  let at = 4
  for (let n = view.getUint32(0); n > 0 && at + 16 <= bytes.length; n--) {
    const id = view.getUint32(at), size = view.getUint32(at + 12), body = at + 16
    if (body + size > bytes.length) break
    if (id === 1 && size >= 4) {
      const planes = view.getUint32(body)
      if (planes >= 1 && planes <= 4 && size >= 4 + planes * 48 + 16) {
        found.warp = {
          planes: Array.from({ length: planes }, (_, p) => [0, 1, 2, 3, 4, 5].map((i) => view.getFloat64(body + 4 + p * 48 + 8 * i))),
          centre: [view.getFloat64(body + 4 + planes * 48), view.getFloat64(body + 12 + planes * 48)],
        }
      }
    } else if (id === 3 && size >= 56) {
      found.vignette = {
        k: [0, 1, 2, 3, 4].map((i) => view.getFloat64(body + 8 * i)),
        centre: [view.getFloat64(body + 40), view.getFloat64(body + 48)],
      }
    }
    at = body + size
  }
  return found
}

/**
 * What a file says of its lens, from its bytes (a Uint8Array): `{ make, model, lensMake, lensModel,
 * focalLength, aperture, distance, orientation, builtIn }`, any of them null when absent. `builtIn` is
 * null, `{ kind: 'rw2-distortion', words }` or `{ kind: 'dng-warp', warp, vignette, area, crop }`
 * (`area`: the image the opcodes are defined on, `crop`: the default crop within it, pixels).
 */
export function readLensData(bytes) {
  const out = { make: null, model: null, lensMake: null, lensModel: null, focalLength: null, aperture: null, distance: null, orientation: 1, builtIn: null }
  const file = tiff(bytes)
  if (!file) return out
  const all = file.ifds()
  const first = (tag) => all.find((ifd) => ifd.has(tag))?.get(tag)
  const value = (tag, read) => {
    const e = first(tag)
    return e ? read(e) : null
  }
  out.make = value(TAG.make, file.text)
  out.model = value(TAG.model, file.text)
  out.orientation = all[0]?.get(TAG.orientation) ? file.number(all[0].get(TAG.orientation)) : 1
  out.focalLength = value(TAG.focalLength, (e) => file.number(e))
  out.aperture = value(TAG.fNumber, (e) => file.number(e))
  // EXIF's subject distance: 0 is unknown, a numerator of 0xFFFFFFFF is infinity.
  out.distance = value(TAG.subjectDistance, (e) => {
    const d = file.number(e)
    return d >= 0xffffffff ? Infinity : d > 0 ? d : null
  })
  out.lensMake = value(TAG.lensMake, file.text)
  out.lensModel = value(TAG.lensModel, file.text)
  const panasonic = all[0]?.get(TAG.panasonicDistortion)
  if (panasonic && panasonic.count * (panasonic.type === 7 ? 1 : 2) >= 32) {
    const words = new Int16Array(16)
    const raw = file.raw(panasonic)
    const view = new DataView(raw.buffer, raw.byteOffset, 32)
    for (let i = 0; i < 16; i++) words[i] = view.getInt16(2 * i, true)
    // A tag that switches no correction on is no built-in correction: a new edit must not ask for it.
    if (rw2CorrectsDistortion(words)) out.builtIn = { kind: 'rw2-distortion', words: Array.from(words) }
    // A RW2 keeps its EXIF (focal length, lens) in the JPEG preview it embeds.
    const preview = all[0].get(TAG.panasonicJpgFromRaw)
    if (preview) Object.assign(out, exifOfJPEG(file.raw(preview), out))
  }
  const list3 = first(TAG.opcodeList3)
  if (list3) {
    const found = opcodes(file.raw(list3))
    if (found.warp || found.vignette) {
      const rawIFD = all.find((ifd) => ifd.get(TAG.newSubfileType) && file.number(ifd.get(TAG.newSubfileType)) === 0 && ifd.has(TAG.imageWidth)) ?? all[0]
      const width = file.number(rawIFD.get(TAG.imageWidth)), height = file.number(rawIFD.get(TAG.imageLength))
      const active = rawIFD.get(TAG.activeArea)
      const area = active
        ? { width: file.number(active, 3) - file.number(active, 1), height: file.number(active, 2) - file.number(active, 0) }
        : { width, height }
      const origin = rawIFD.get(TAG.defaultCropOrigin), size = rawIFD.get(TAG.defaultCropSize)
      const crop = origin && size
        ? { x: file.number(origin, 0), y: file.number(origin, 1), width: file.number(size, 0), height: file.number(size, 1) }
        : { x: 0, y: 0, ...area }
      out.builtIn = { kind: 'dng-warp', warp: found.warp ?? null, vignette: found.vignette ?? null, area, crop }
    }
  }
  return out
}

/** The EXIF fields of a JPEG's APP1 segment, filling those `known` lacks. */
function exifOfJPEG(jpeg, known) {
  for (let at = 2; at + 4 < jpeg.length; ) {
    if (jpeg[at] !== 0xff) break
    const marker = jpeg[at + 1], length = (jpeg[at + 2] << 8) | jpeg[at + 3]
    if (marker === 0xe1 && String.fromCharCode(...jpeg.subarray(at + 4, at + 8)) === 'Exif') {
      const inner = readLensData(jpeg.subarray(at + 10, at + 2 + length))
      const filled = {}
      for (const key of ['make', 'model', 'lensMake', 'lensModel', 'focalLength', 'aperture', 'distance'])
        filled[key] = known[key] ?? inner[key]
      return filled
    }
    if (marker === 0xda) break
    at += 2 + length
  }
  return {}
}

/**
 * The built-in correction as a RadialModel in the decoded original's own pixels and orientation
 * (before its EXIF orientation), or null. `width` and `height` are the decoded image's (after the
 * default crop, before the orientation).
 */
export function builtInModel(builtIn, width, height) {
  if (!builtIn) return null
  if (builtIn.kind === 'rw2-distortion') return rw2DistortionModel({ width, height, words: builtIn.words })
  if (builtIn.kind !== 'dng-warp') return null
  const { area, crop, warp, vignette } = builtIn
  // The opcodes' image is the whole area; ours is its default crop, scaled to the decoded size.
  const sx = width / crop.width, sy = height / crop.height
  const toOurs = ([fx, fy]) => [(fx * area.width - crop.x) * sx, (fy * area.height - crop.y) * sy]
  const reachOf = ([cx, cy]) => Math.max(Math.hypot(cx, cy), Math.hypot(area.width - cx, cy), Math.hypot(cx, area.height - cy), Math.hypot(area.width - cx, area.height - cy))
  const base = warp
    ? dngWarpModel({ width: area.width, height: area.height, centre: warp.centre, planes: warp.planes })
    : null
  const centre = toOurs((warp ?? vignette).centre)
  const scale = Math.sqrt(sx * sy)
  let attenuation = () => 1
  if (vignette) {
    const vc = [vignette.centre[0] * area.width, vignette.centre[1] * area.height], reach = reachOf(vc)
    const [k0, k1, k2, k3, k4] = vignette.k
    attenuation = (r) => {
      const n = r / scale / reach, n2 = n * n
      return 1 / (1 + k0 * n2 + k1 * n2 ** 2 + k2 * n2 ** 3 + k3 * n2 ** 4 + k4 * n2 ** 5)
    }
  }
  return {
    width,
    height,
    centre,
    source: base ? (c, r) => base.source(c, r / scale) * scale : (_, r) => r,
    attenuation,
    distortion: !!warp,
    chromaticAberration: !!warp && warp.planes.length > 1,
    vignetting: !!vignette,
  }
}
