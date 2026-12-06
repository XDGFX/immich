// A golden's record (engine/README.md, "Golden renders"): what the repository keeps of a golden PNG
// instead of the PNG. The exact hash of its pixels decides a match; the fingerprint (per channel a
// histogram, the mean and five percentiles, and a 32 × 32 grid of tile means) says how far and where
// a render that does not match has moved. Samples are on the 16-bit scale: an 8-bit render's are
// multiplied by 257, so 257 is one 8-bit level.
import { createHash } from 'node:crypto'
import { inflateSync } from 'node:zlib'

export const GRID = 32
export const PERCENTILES = [1, 5, 50, 95, 99]
/** The goldens' tolerance, one 8-bit level, on the 16-bit scale. */
export const ONE_LEVEL = 257

/** An RGB or RGBA PNG of 8 or 16 bits: { width, height, rgb } with rgb 16-bit RGB samples. */
export function readPNG(bytes) {
  if (bytes.readUInt32BE(0) !== 0x89504e47) throw new Error('Not a PNG.')
  let at = 8, width = 0, height = 0, depth = 0, type = 0
  const data = []
  while (at < bytes.length) {
    const length = bytes.readUInt32BE(at), kind = bytes.toString('latin1', at + 4, at + 8), body = bytes.subarray(at + 8, at + 8 + length)
    if (kind === 'IHDR') {
      width = body.readUInt32BE(0)
      height = body.readUInt32BE(4)
      depth = body[8]
      type = body[9]
      if (body[12] !== 0) throw new Error('An interlaced PNG.')
    } else if (kind === 'IDAT') data.push(body)
    at += 12 + length
  }
  const channels = { 2: 3, 6: 4 }[type]
  if (!channels || (depth !== 8 && depth !== 16)) throw new Error(`A PNG of type ${type}, ${depth} bits: RGB or RGBA of 8 or 16 bits only.`)
  const pixel = (channels * depth) / 8, stride = width * pixel
  const raw = inflateSync(Buffer.concat(data)), lines = Buffer.alloc(height * stride)
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)], line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1))
    for (let x = 0; x < stride; x++) {
      const left = x >= pixel ? lines[y * stride + x - pixel] : 0, up = y ? lines[(y - 1) * stride + x] : 0
      const corner = x >= pixel && y ? lines[(y - 1) * stride + x - pixel] : 0
      let value = line[x]
      if (filter === 1) value += left
      else if (filter === 2) value += up
      else if (filter === 3) value += (left + up) >> 1
      else if (filter === 4) {
        const p = left + up - corner, pa = Math.abs(p - left), pb = Math.abs(p - up), pc = Math.abs(p - corner)
        value += pa <= pb && pa <= pc ? left : pb <= pc ? up : corner
      }
      lines[y * stride + x] = value & 255
    }
  }
  const rgb = new Uint16Array(width * height * 3)
  for (let p = 0; p < width * height; p++)
    for (let c = 0; c < 3; c++)
      rgb[p * 3 + c] = depth === 16 ? lines.readUInt16BE((p * channels + c) * 2) : lines[p * channels + c] * 257
  return { width, height, rgb }
}

/** The exact hash: SHA-256 of the 16-bit RGB samples, little-endian, row by row. */
export function pixelHash({ rgb }) {
  const bytes = Buffer.alloc(rgb.length * 2)
  for (let i = 0; i < rgb.length; i++) bytes.writeUInt16LE(rgb[i], i * 2)
  return createHash('sha256').update(bytes).digest('hex')
}

/** The fingerprint of an image's pixels. */
export function fingerprint({ width, height, rgb }) {
  const n = width * height
  const channels = [0, 1, 2].map((c) => {
    const counts = new Uint32Array(65536)
    let sum = 0
    for (let p = 0; p < n; p++) {
      counts[rgb[p * 3 + c]]++
      sum += rgb[p * 3 + c]
    }
    const histogram = new Array(256).fill(0)
    for (let v = 0; v < 65536; v++) histogram[v >> 8] += counts[v]
    const percentiles = {}
    let seen = 0, v = 0
    for (const q of PERCENTILES) {
      const rank = Math.ceil((q / 100) * n)
      while (seen + counts[v] < rank) seen += counts[v++]
      percentiles[q] = v
    }
    return { histogram, mean: Math.round((sum / n) * 100) / 100, percentiles }
  })
  // Tile (i, j) covers columns [floor(i·w/32), floor((i+1)·w/32)) and rows likewise.
  const grid = [0, 1, 2].map(() => new Array(GRID * GRID).fill(0))
  for (let j = 0; j < GRID; j++) {
    const y0 = Math.floor((j * height) / GRID), y1 = Math.floor(((j + 1) * height) / GRID)
    for (let i = 0; i < GRID; i++) {
      const x0 = Math.floor((i * width) / GRID), x1 = Math.floor(((i + 1) * width) / GRID)
      const sums = [0, 0, 0]
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) for (let c = 0; c < 3; c++) sums[c] += rgb[(y * width + x) * 3 + c]
      const count = Math.max(1, (x1 - x0) * (y1 - y0))
      for (let c = 0; c < 3; c++) grid[c][j * GRID + i] = Math.round(sums[c] / count)
    }
  }
  return { channels, grid: { columns: GRID, rows: GRID, means: grid } }
}

const NAMES = ['red', 'green', 'blue']

/**
 * How far a render's fingerprint is from a record's: per channel the largest percentile shift and
 * the mean's, and the worst tiles (column, row, channel, shift), all on the 16-bit scale. `within`
 * is whether every one is at most `tolerance`: a render whose every sample is within it always is.
 */
export function compareFingerprints(recorded, rendered, tolerance = ONE_LEVEL) {
  const channels = recorded.channels.map((was, c) => {
    const now = rendered.channels[c]
    const shifts = PERCENTILES.map((q) => Math.abs(now.percentiles[q] - was.percentiles[q]))
    return { channel: NAMES[c], percentileShift: Math.max(...shifts), meanShift: Math.abs(now.mean - was.mean) }
  })
  const tiles = []
  for (let c = 0; c < 3; c++)
    recorded.grid.means[c].forEach((was, t) => {
      const shift = Math.abs(rendered.grid.means[c][t] - was)
      if (shift) tiles.push({ column: t % recorded.grid.columns, row: Math.floor(t / recorded.grid.columns), channel: NAMES[c], shift })
    })
  tiles.sort((a, b) => b.shift - a.shift)
  const largest = Math.max(0, ...channels.map((c) => Math.max(c.percentileShift, c.meanShift)), ...tiles.map((t) => t.shift))
  return { within: largest <= tolerance, largest, channels, worstTiles: tiles.slice(0, 5) }
}

/** A record's pixel part, from a PNG's bytes. */
export function pixelRecord(png) {
  const image = readPNG(png)
  return { width: image.width, height: image.height, pixelSha256: pixelHash(image), fingerprint: fingerprint(image) }
}
