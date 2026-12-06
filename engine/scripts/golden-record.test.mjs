// A golden's record (golden-record.mjs): the PNG read back exactly, the hash that decides a match,
// and the fingerprint that says how far and where a render moved. Run: node --test engine/scripts/
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { encodePNG16 } from '../render/png16.mjs'
import { GRID, ONE_LEVEL, compareFingerprints, fingerprint, pixelHash, readPNG } from './golden-record.mjs'

const width = 96, height = 64
/** A smooth synthetic image as RGBA16, with `shift` added to the samples in a rectangle. */
function image(shift = 0, area = { x: 0, y: 0, width: 0, height: 0 }) {
  const pixels = new Uint16Array(width * height * 4)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const inside = x >= area.x && x < area.x + area.width && y >= area.y && y < area.y + area.height
      for (let c = 0; c < 3; c++) pixels[(y * width + x) * 4 + c] = Math.min(65535, 400 * x + 300 * y + 5000 * c + (inside ? shift : 0))
      pixels[(y * width + x) * 4 + 3] = 65535
    }
  return pixels
}
const png = async (pixels) => {
  const parts = []
  for await (const part of encodePNG16({ width, height, pixels })) parts.push(part)
  return Buffer.concat(parts)
}

test('a 16-bit PNG reads back sample for sample', async () => {
  const pixels = image()
  const read = readPNG(await png(pixels))
  assert.equal(read.width, width)
  for (let p = 0; p < width * height; p++) for (let c = 0; c < 3; c++) assert.equal(read.rgb[p * 3 + c], pixels[p * 4 + c])
})

test('one sample changed changes the exact hash', async () => {
  const pixels = image()
  const before = pixelHash(readPNG(await png(pixels)))
  pixels[(10 * width + 10) * 4 + 1] += 1
  assert.notEqual(pixelHash(readPNG(await png(pixels))), before)
})

test('the fingerprint passes a render within one 8-bit level and fails one beyond, naming where', async () => {
  const recorded = fingerprint(readPNG(await png(image())))
  assert.equal(recorded.grid.means[0].length, GRID * GRID)
  const near = compareFingerprints(recorded, fingerprint(readPNG(await png(image(ONE_LEVEL, { x: 0, y: 0, width, height })))))
  assert.ok(near.within, JSON.stringify(near))
  // Three levels brighter in the top-right corner only.
  const corner = { x: 72, y: 0, width: 24, height: 16 }
  const moved = compareFingerprints(recorded, fingerprint(readPNG(await png(image(3 * ONE_LEVEL, corner)))))
  assert.equal(moved.within, false)
  assert.ok(moved.worstTiles.length > 0)
  for (const tile of moved.worstTiles) {
    assert.ok(tile.column >= Math.floor((corner.x * GRID) / width), JSON.stringify(tile))
    assert.ok(tile.row < Math.ceil(((corner.y + corner.height) * GRID) / height), JSON.stringify(tile))
  }
})
