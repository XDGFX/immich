// Immich fork: an image's pixel size from its header, for the formats the engine decodes besides
// camera raws (which LibRaw sizes, addon.cpp `probe`): PNG, JPEG, TIFF, HEIF and AVIF, OpenEXR.
// It reads only the bytes it needs, asynchronously, so a slow share does not stall the server.
// Null when the format is none of these, the header is cut short, a size is not positive, or the
// file asks for more work than a header needs: the server then refuses it.
import { open } from 'node:fs/promises'

/**
 * What one file may cost. A header may sit anywhere in the file (libtiff writes the IFD after the
 * pixels; HEIF's meta may follow mdat), so offsets are not bounded; the reads are. Real headers
 * take a few dozen reads (the fixtures' JPEGs under 20); hostile ones are refused at these.
 */
export const BUDGET = { reads: 128, bytes: 1024 * 1024, read: 64 * 1024, ifdEntries: 4096, subIFDs: 32, ifds: 64 }

class Refused extends Error {}

/** Reads ranges of a file, within BUDGET. */
async function reader(path) {
  const handle = await open(path, 'r')
  const { size } = await handle.stat()
  let reads = 0, bytes = 0
  return {
    size,
    close: () => handle.close(),
    async read(offset, length) {
      if (!Number.isSafeInteger(offset) || offset < 0 || length <= 0 || offset + length > size) return null
      if (length > BUDGET.read || ++reads > BUDGET.reads || (bytes += length) > BUDGET.bytes) throw new Refused()
      const buffer = Buffer.alloc(length)
      const { bytesRead } = await handle.read(buffer, 0, length, offset)
      return bytesRead === length ? buffer : null
    },
  }
}

const larger = (a, b) => (!a || (b && b.width * b.height > a.width * a.height) ? b : a)

async function png(file) {
  const head = await file.read(0, 24)
  return head && head.toString('latin1', 12, 16) === 'IHDR' ? { width: head.readUInt32BE(16), height: head.readUInt32BE(20) } : null
}

// ITU T.81 B.1.1: markers are 0xFF then a code, and any number of 0xFF fill bytes may come before
// one. Start of frame is C0–CF except DHT (C4), JPG (C8) and DAC (CC). Each step is one read, so
// the budget bounds fill bytes and segments alike.
async function jpeg(file) {
  let at = 2
  for (;;) {
    const head = await file.read(at, 9)
    if (!head || head[0] !== 0xff) return null
    const marker = head[1]
    if (marker === 0xff) {
      at += 1
      continue
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      at += 2
      continue
    }
    if (marker === 0xd9 || marker === 0xda) return null
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker))
      return { width: head.readUInt16BE(7), height: head.readUInt16BE(5) }
    at += 2 + head.readUInt16BE(2)
  }
}

// TIFF 6.0: the largest image across the IFD chain and the SubIFDs (tag 330) it points at.
async function tiff(file, little) {
  const u16 = (b, o) => (little ? b.readUInt16LE(o) : b.readUInt16BE(o))
  const u32 = (b, o) => (little ? b.readUInt32LE(o) : b.readUInt32BE(o))
  const head = await file.read(4, 4)
  if (!head) return null
  const pending = [u32(head, 0)], seen = new Set()
  let best = null
  for (let next = 0; next < pending.length; next++) {
    const offset = pending[next]
    if (!offset || seen.has(offset)) continue
    if (seen.size >= BUDGET.ifds) throw new Refused()
    seen.add(offset)
    const count = await file.read(offset, 2)
    if (!count) return null
    const n = u16(count, 0)
    if (n > BUDGET.ifdEntries) throw new Refused()
    const entries = await file.read(offset + 2, n * 12 + 4)
    if (!entries) return null
    let width = 0, height = 0
    for (let i = 0; i < n; i++) {
      const e = i * 12, tag = u16(entries, e), type = u16(entries, e + 2), values = u32(entries, e + 4)
      const value = type === 3 ? u16(entries, e + 8) : u32(entries, e + 8)
      if (tag === 256) width = value
      else if (tag === 257) height = value
      else if (tag === 330) {
        if (values > BUDGET.subIFDs) throw new Refused()
        if (values === 1) pending.push(value)
        else {
          const list = await file.read(value, values * 4)
          if (list) for (let k = 0; k < values; k++) pending.push(u32(list, k * 4))
        }
      }
    }
    if (width && height) best = larger(best, { width, height })
    pending.push(u32(entries, n * 12))
  }
  return best
}

// ISO/IEC 14496-12 boxes (a size of 1 means a 64-bit size follows the type); ISO/IEC 23008-12
// ispe properties in meta/iprp/ipco. A grid image's ispe is the whole picture and each tile's is
// smaller, so the largest is the decoded size.
async function heif(file) {
  let best = null
  async function walk(start, end, depth) {
    for (let at = start; at + 8 <= end; ) {
      const head = await file.read(at, 16)
      if (!head && at + 8 > end) return
      const short = head ?? (await file.read(at, 8))
      if (!short) return
      const type = short.toString('latin1', 4, 8)
      let size = short.readUInt32BE(0), header = 8
      if (size === 1) {
        if (!head) return
        size = Number(head.readBigUInt64BE(8))
        header = 16
      } else if (size === 0) size = end - at
      if (size < header || !Number.isSafeInteger(at + size)) return
      if (type === 'ispe') {
        const body = await file.read(at + header + 4, 8)
        if (body) best = larger(best, { width: body.readUInt32BE(0), height: body.readUInt32BE(4) })
      } else if (depth < 4 && (type === 'meta' || type === 'iprp' || type === 'ipco')) {
        await walk(at + header + (type === 'meta' ? 4 : 0), Math.min(end, at + size), depth + 1)
      }
      at += size
    }
  }
  await walk(0, file.size, 0)
  return best
}

// OpenEXR: attributes (name, type, little-endian size, value) up to an empty name; dataWindow is
// a box2i of xMin, yMin, xMax, yMax.
async function exr(file) {
  let at = 8
  for (;;) {
    const chunk = await file.read(at, Math.min(256 + 4, file.size - at))
    if (!chunk || chunk[0] === 0) return null
    const nameEnd = chunk.indexOf(0), typeEnd = chunk.indexOf(0, nameEnd + 1)
    if (nameEnd < 0 || typeEnd < 0 || typeEnd + 4 >= chunk.length) return null
    const name = chunk.toString('latin1', 0, nameEnd)
    const size = chunk.readInt32LE(typeEnd + 1)
    if (size < 0) return null
    if (name === 'dataWindow') {
      const box = await file.read(at + typeEnd + 5, 16)
      if (!box) return null
      return { width: box.readInt32LE(8) - box.readInt32LE(0) + 1, height: box.readInt32LE(12) - box.readInt32LE(4) + 1 }
    }
    at += typeEnd + 5 + size
  }
}

/** A size is two positive whole numbers. */
export const isSize = (size) => !!size && Number.isSafeInteger(size.width) && Number.isSafeInteger(size.height) && size.width > 0 && size.height > 0

export async function imageSize(path) {
  let file
  try {
    file = await reader(path)
  } catch {
    return null
  }
  try {
    const magic = await file.read(0, Math.min(12, file.size))
    if (!magic || magic.length < 12) return null
    let size = null
    if (magic.readUInt32BE(0) === 0x89504e47) size = await png(file)
    else if (magic[0] === 0xff && magic[1] === 0xd8) size = await jpeg(file)
    else if (magic.toString('latin1', 0, 4) === 'II*\0') size = await tiff(file, true)
    else if (magic.toString('latin1', 0, 4) === 'MM\0*') size = await tiff(file, false)
    else if (magic.readUInt32LE(0) === 0x01312f76) size = await exr(file)
    else if (magic.toString('latin1', 4, 8) === 'ftyp') size = await heif(file)
    return isSize(size) ? size : null
  } catch {
    return null
  } finally {
    await file.close()
  }
}
