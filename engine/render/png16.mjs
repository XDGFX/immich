// Immich fork: immich-render's output, a lossless 16-bit RGB PNG in Display P3 (the sRGB transfer)
// with the Display P3 ICC profile in its iCCP chunk. Written as a stream of chunks, so a 24-megapixel
// image is never held compressed and uncompressed at once.
import { deflateSync, createDeflate, crc32, inflateSync } from 'node:zlib'
import { iccProfile } from '../fotufilm/web/src/color-profiles.js'

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

function chunk(type, data) {
  const head = Buffer.alloc(8)
  head.writeUInt32BE(data.length, 0)
  head.write(type, 4, 'latin1')
  const tail = Buffer.alloc(4)
  tail.writeUInt32BE(crc32(data, crc32(head.subarray(4))) >>> 0, 0)
  return Buffer.concat([head, data, tail])
}

/**
 * Yields the PNG's bytes for RGBA16 pixels (native-endian Uint16, as the engine writes them),
 * dropping alpha. `level` is zlib's compression level: 1 keeps encoding quick.
 */
export async function* encodePNG16({ width, height, pixels }, { level = 1 } = {}) {
  const samples = new Uint16Array(pixels.buffer, pixels.byteOffset, width * height * 4)
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header.set([16, 2, 0, 0, 0], 8) // 16 bits, truecolour, deflate, adaptive filtering, no interlace
  yield SIGNATURE
  yield chunk('IHDR', header)
  const name = Buffer.from('Display P3\0\0', 'latin1') // the profile's name, then method 0
  yield chunk('iCCP', Buffer.concat([name, deflateSync(Buffer.from(iccProfile('display-p3')))]))

  const deflate = createDeflate({ level })
  const compressed = []
  deflate.on('data', (data) => compressed.push(data))
  const ended = new Promise((resolve, reject) => deflate.on('end', resolve).on('error', reject))
  const row = Buffer.alloc(1 + width * 6) // filter type 0, then big-endian RGB
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const source = (y * width + x) * 4
      row.writeUInt16BE(samples[source], 1 + x * 6)
      row.writeUInt16BE(samples[source + 1], 3 + x * 6)
      row.writeUInt16BE(samples[source + 2], 5 + x * 6)
    }
    if (!deflate.write(Buffer.from(row))) await new Promise((resolve) => deflate.once('drain', resolve))
    if (compressed.length) yield chunk('IDAT', Buffer.concat(compressed.splice(0)))
  }
  deflate.end()
  await ended
  if (compressed.length) yield chunk('IDAT', Buffer.concat(compressed))
  yield chunk('IEND', Buffer.alloc(0))
}

/**
 * Reads back a PNG `encodePNG16` wrote (16-bit RGB, unfiltered rows): { width, height, rgb }, the
 * samples as a Uint16Array. Anything else is refused rather than misread.
 */
export function decodePNG16(png) {
  if (!png.subarray(0, 8).equals(SIGNATURE)) throw new Error('Not a PNG.')
  let width = 0, height = 0
  const data = []
  for (let at = 8; at < png.length; ) {
    const length = png.readUInt32BE(at), type = png.toString('latin1', at + 4, at + 8)
    const body = png.subarray(at + 8, at + 8 + length)
    if (type === 'IHDR') {
      width = body.readUInt32BE(0)
      height = body.readUInt32BE(4)
      if (body[8] !== 16 || body[9] !== 2 || body[12] !== 0) throw new Error('Not a 16-bit RGB PNG.')
    } else if (type === 'IDAT') data.push(body)
    at += 12 + length
  }
  const raw = inflateSync(Buffer.concat(data))
  const rgb = new Uint16Array(width * height * 3)
  const stride = 1 + width * 6
  for (let y = 0; y < height; y++) {
    if (raw[y * stride] !== 0) throw new Error('Filtered rows are not read here.')
    for (let i = 0; i < width * 3; i++) rgb[y * width * 3 + i] = raw.readUInt16BE(y * stride + 1 + i * 2)
  }
  return { width, height, rgb }
}
