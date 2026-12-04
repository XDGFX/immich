// immich-render's PNG writer at its seam: the bytes a decoder reads back.
// Run: node --test engine/render/png16.test.mjs
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { crc32, inflateSync } from 'node:zlib'
import { iccProfile } from '../fotufilm/web/src/color-profiles.js'
import { encodePNG16 } from './png16.mjs'

function chunks(png) {
  const found = []
  for (let at = 8; at < png.length; ) {
    const length = png.readUInt32BE(at), type = png.toString('latin1', at + 4, at + 8)
    const data = png.subarray(at + 8, at + 8 + length)
    assert.equal(png.readUInt32BE(at + 8 + length), crc32(png.subarray(at + 4, at + 8 + length)) >>> 0, type)
    found.push({ type, data })
    at += 12 + length
  }
  return found
}

test('16-bit RGB samples come back exactly, alpha dropped, with the Display P3 profile', async () => {
  const width = 3, height = 2
  const values = [0, 1, 255, 256, 32768, 65535, 4660, 22136, 39612, 1, 2, 3, 65534, 7, 8, 9, 10, 11]
  const rgba = new Uint16Array(width * height * 4)
  for (let p = 0; p < width * height; p++) rgba.set([...values.slice(p * 3, p * 3 + 3), 65535], p * 4)
  const parts = []
  for await (const part of encodePNG16({ width, height, pixels: Buffer.from(rgba.buffer) })) parts.push(part)
  const png = Buffer.concat(parts)

  const found = chunks(png)
  assert.deepEqual(found.map((c) => c.type).filter((t, i, all) => all.indexOf(t) === i), ['IHDR', 'iCCP', 'IDAT', 'IEND'])
  const header = found[0].data
  assert.deepEqual([header.readUInt32BE(0), header.readUInt32BE(4), header[8], header[9]], [width, height, 16, 2])
  const icc = found[1].data
  const nul = icc.indexOf(0)
  assert.equal(icc.toString('latin1', 0, nul), 'Display P3')
  assert.deepEqual(inflateSync(icc.subarray(nul + 2)), Buffer.from(iccProfile('display-p3')))

  const raw = inflateSync(Buffer.concat(found.filter((c) => c.type === 'IDAT').map((c) => c.data)))
  const read = []
  for (let y = 0; y < height; y++) {
    assert.equal(raw[y * (1 + width * 6)], 0)
    for (let i = 0; i < width * 3; i++) read.push(raw.readUInt16BE(y * (1 + width * 6) + 1 + i * 2))
  }
  assert.deepEqual(read, values)
})
