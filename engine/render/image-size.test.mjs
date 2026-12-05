// Image sizes read from headers (image-size.mjs): what the pixel limit checks where LibRaw cannot
// open the file. Each header is built here to the format's specification.
import assert from 'node:assert/strict'
import { closeSync, mkdtempSync, openSync, writeFileSync, writeSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { imageSize } from './image-size.mjs'

const scratch = mkdtempSync(join(tmpdir(), 'image-size-test-'))
const file = (name, bytes) => {
  const path = join(scratch, name)
  writeFileSync(path, bytes)
  return path
}
const u16 = (v) => [v >> 8, v & 0xff]
const u32 = (v) => [(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff]
const box = (type, ...content) => {
  const body = Buffer.concat(content.map((c) => (Buffer.isBuffer(c) ? c : Buffer.from(c))))
  return Buffer.concat([Buffer.from(u32(8 + body.length)), Buffer.from(type, 'latin1'), body])
}
// ISO/IEC 23008-12 ispe: a full box (version, flags) then width and height.
const ispe = (width, height) => box('ispe', [0, 0, 0, 0, ...u32(width), ...u32(height)])

test('PNG: IHDR', async () => {
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]), Buffer.from('IHDR'), Buffer.from([...u32(9000), ...u32(7000), 8, 6, 0, 0, 0])])
  assert.deepEqual(await imageSize(file('a.png', png)), { width: 9000, height: 7000 })
})

test('JPEG: the frame header, past a large APP segment and 0xFF fill bytes before a marker', async () => {
  const app = Buffer.concat([Buffer.from([0xff, 0xe1, ...u16(65000)]), Buffer.alloc(64998)])
  const sof = Buffer.from([0xff, 0xff, 0xff, 0xc2, ...u16(11), 8, ...u16(3000), ...u16(4000), 3, 0, 0, 0])
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8]), app, app, app, sof])
  assert.deepEqual(await imageSize(file('a.jpg', jpeg)), { width: 4000, height: 3000 })
})

test('TIFF: the largest image in the IFD chain and its SubIFDs, either byte order', async () => {
  // Little-endian: IFD0 a 160x120 thumbnail pointing at a SubIFD of 6000x4000.
  const entry = (tag, type, value) => {
    const b = Buffer.alloc(12)
    b.writeUInt16LE(tag, 0)
    b.writeUInt16LE(type, 2)
    b.writeUInt32LE(1, 4)
    if (type === 3) b.writeUInt16LE(value, 8)
    else b.writeUInt32LE(value, 8)
    return b
  }
  const ifd = (entries, next = 0) => {
    const head = Buffer.alloc(2)
    head.writeUInt16LE(entries.length)
    const tail = Buffer.alloc(4)
    tail.writeUInt32LE(next)
    return Buffer.concat([head, ...entries, tail])
  }
  const ifd0 = ifd([entry(256, 3, 160), entry(257, 3, 120), entry(330, 4, 8 + 2 + 3 * 12 + 4)])
  const sub = ifd([entry(256, 4, 6000), entry(257, 4, 4000)])
  const tiff = Buffer.concat([Buffer.from('II'), Buffer.from([42, 0, 8, 0, 0, 0]), ifd0, sub])
  assert.deepEqual(await imageSize(file('a.tif', tiff)), { width: 6000, height: 4000 })
  // Big-endian, one IFD.
  const be = Buffer.from([0x4d, 0x4d, 0, 42, ...u32(8), ...u16(2), ...u16(256), ...u16(3), ...u32(1), ...u16(7000), 0, 0, ...u16(257), ...u16(3), ...u32(1), ...u16(5000), 0, 0, ...u32(0)])
  assert.deepEqual(await imageSize(file('b.tif', be)), { width: 7000, height: 5000 })
})

test('HEIF: the largest ispe property, which is the primary grid rather than one of its tiles', async () => {
  const ftyp = box('ftyp', 'heic', [0, 0, 0, 0], 'mif1heic')
  const meta = box('meta', [0, 0, 0, 0], box('hdlr', Buffer.alloc(25)), box('iprp', box('ipco', ispe(512, 512), ispe(8064, 6048), ispe(512, 512))))
  assert.deepEqual(await imageSize(file('a.heic', Buffer.concat([ftyp, meta]))), { width: 8064, height: 6048 })
})

test('OpenEXR: the data window', async () => {
  const attribute = (name, type, value) => Buffer.concat([Buffer.from(`${name}\0${type}\0`, 'latin1'), Buffer.from(u32(value.length).reverse()), value])
  const box2i = Buffer.alloc(16)
  ;[0, 0, 5999, 3999].forEach((v, i) => box2i.writeInt32LE(v, i * 4))
  const exr = Buffer.concat([Buffer.from([0x76, 0x2f, 0x31, 0x01, 2, 0, 0, 0]), attribute('compression', 'compression', Buffer.from([0])), attribute('dataWindow', 'box2i', box2i), Buffer.from([0])])
  assert.deepEqual(await imageSize(file('a.exr', exr)), { width: 6000, height: 4000 })
})

test('anything else, or a header cut short, has no size', async () => {
  assert.equal(await imageSize(file('a.txt', 'not an image')), null)
  assert.equal(await imageSize(file('cut.jpg', Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff]))), null)
  assert.equal(await imageSize(join(scratch, 'missing.jpg')), null)
})

/** A file whose bytes are `parts` at their offsets, sparse between them. */
const sparse = (name, parts) => {
  const path = join(scratch, name)
  const fd = openSync(path, 'w')
  for (const [offset, bytes] of parts) writeSync(fd, bytes, 0, bytes.length, offset)
  closeSync(fd)
  return path
}
const ifdLE = (entries, next = 0) => {
  const b = Buffer.alloc(2 + entries.length * 12 + 4)
  b.writeUInt16LE(entries.length, 0)
  entries.forEach(([tag, type, count, value], i) => {
    b.writeUInt16LE(tag, 2 + i * 12)
    b.writeUInt16LE(type, 4 + i * 12)
    b.writeUInt32LE(count, 6 + i * 12)
    if (type === 3) b.writeUInt16LE(value, 10 + i * 12)
    else b.writeUInt32LE(value, 10 + i * 12)
  })
  b.writeUInt32LE(next, 2 + entries.length * 12)
  return b
}
const tiffHead = (ifd) => Buffer.from([0x49, 0x49, 42, 0, ...u32(ifd).reverse()])

test('TIFF: an IFD after 20 MB of pixel data, as libtiff writes by default', async () => {
  const at = 20 * 1024 * 1024
  const path = sparse('late-ifd.tif', [[0, tiffHead(at)], [at, ifdLE([[256, 4, 1, 6000], [257, 4, 1, 4000]])]])
  assert.deepEqual(await imageSize(path), { width: 6000, height: 4000 })
})

test('HEIF: meta after a 64-bit mdat box of 20 MB', async () => {
  const ftyp = box('ftyp', 'heic', [0, 0, 0, 0], 'mif1heic')
  const mdatSize = 20 * 1024 * 1024
  const mdatHead = Buffer.from([0, 0, 0, 1, ...Buffer.from('mdat'), 0, 0, 0, 0, ...u32(mdatSize)])
  const meta = box('meta', [0, 0, 0, 0], box('iprp', box('ipco', ispe(8064, 6048))))
  const path = sparse('late-meta.heic', [[0, ftyp], [ftyp.length, mdatHead], [ftyp.length + mdatSize, meta]])
  assert.deepEqual(await imageSize(path), { width: 8064, height: 6048 })
})

test('a size that is not positive is no size', async () => {
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]), Buffer.from('IHDR'), Buffer.alloc(13)])
  assert.equal(await imageSize(file('zero.png', png)), null)
  const attribute = (name, type, value) => Buffer.concat([Buffer.from(`${name}\0${type}\0`, 'latin1'), Buffer.from(u32(value.length).reverse()), value])
  const box2i = Buffer.alloc(16)
  ;[10, 0, 5, 3999].forEach((v, i) => box2i.writeInt32LE(v, i * 4))
  const exr = Buffer.concat([Buffer.from([0x76, 0x2f, 0x31, 0x01, 2, 0, 0, 0]), attribute('dataWindow', 'box2i', box2i), Buffer.from([0])])
  assert.equal(await imageSize(file('backwards.exr', exr)), null)
})

// Hostile headers: each is refused (no size) within a bounded number of reads, not after
// walking whatever the file asks for. Each must finish well inside a health check's interval.
const quickly = async (path) => {
  const started = performance.now()
  const size = await imageSize(path)
  return { size, milliseconds: performance.now() - started }
}

test('hostile: a TIFF asking for 400 000 SubIFDs', async () => {
  const count = 400_000
  const list = Buffer.alloc(count * 4)
  // Every entry points back at IFD0: each is skipped as seen, so only a cap on the list stops it.
  for (let i = 0; i < count; i++) list.writeUInt32LE(8, i * 4)
  const path = file('subifds.tif', Buffer.concat([tiffHead(8), ifdLE([[330, 4, count, 8 + 2 + 12 + 4]]), list]))
  const { size, milliseconds } = await quickly(path)
  assert.equal(size, null)
  assert.ok(milliseconds < 500, `${milliseconds} ms`)
})

test('hostile: a JPEG of 16 MB of 0xFF fill', async () => {
  const path = file('fill.jpg', Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.alloc(16 * 1024 * 1024, 0xff)]))
  const { size, milliseconds } = await quickly(path)
  assert.equal(size, null)
  assert.ok(milliseconds < 500, `${milliseconds} ms`)
})

test('hostile: a HEIF of 2 million empty boxes', async () => {
  const empties = Buffer.alloc(2_000_000 * 8)
  for (let at = 0; at < empties.length; at += 8) empties.writeUInt32BE(8, at), empties.write('free', at + 4, 'latin1')
  const path = file('boxes.heic', Buffer.concat([box('ftyp', 'heic', [0, 0, 0, 0]), empties]))
  const { size, milliseconds } = await quickly(path)
  assert.equal(size, null)
  assert.ok(milliseconds < 500, `${milliseconds} ms`)
})

test('hostile: an OpenEXR of 100 000 attributes', async () => {
  const one = Buffer.from('a\0b\0\0\0\0\0', 'latin1')
  const path = file('attributes.exr', Buffer.concat([Buffer.from([0x76, 0x2f, 0x31, 0x01, 2, 0, 0, 0]), Buffer.concat(Array(100_000).fill(one))]))
  const { size, milliseconds } = await quickly(path)
  assert.equal(size, null)
  assert.ok(milliseconds < 500, `${milliseconds} ms`)
})

test('hostile: a TIFF whose IFD declares 65 535 entries', async () => {
  const path = sparse('wide-ifd.tif', [[0, tiffHead(8)], [8, Buffer.from([0xff, 0xff])], [8 + 2 + 65535 * 12 + 4, Buffer.alloc(1)]])
  const { size, milliseconds } = await quickly(path)
  assert.equal(size, null)
  assert.ok(milliseconds < 500, `${milliseconds} ms`)
})
