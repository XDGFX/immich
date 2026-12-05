// Image sizes read from headers (image-size.mjs): what the pixel limit checks where LibRaw cannot
// open the file. Each header is built here to the format's specification.
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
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
