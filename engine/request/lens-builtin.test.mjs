// What an original's file says of its lens (lens-builtin.mjs), on files built here byte by byte.
// Run: node --test engine/request/
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { builtInModel, readLensData } from './lens-builtin.mjs'

/** A little-endian TIFF: IFD0 of `entries` ({ tag, type, values } or bytes), values after the IFD. */
function tiff(entries, magic = 42) {
  const head = 8, ifdSize = 2 + entries.length * 12 + 4
  let data = head + ifdSize
  const chunks = []
  const ifd = new DataView(new ArrayBuffer(ifdSize))
  ifd.setUint16(0, entries.length, true)
  entries.forEach(({ tag, type, values, bytes }, i) => {
    const size = { 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 8: 2, 12: 8 }[type]
    const raw = bytes ?? (() => {
      const b = new DataView(new ArrayBuffer(size * values.length))
      values.forEach((v, k) => {
        if (type === 3) b.setUint16(k * 2, v, true)
        else if (type === 8) b.setInt16(k * 2, v, true)
        else if (type === 4) b.setUint32(k * 4, v, true)
        else if (type === 5) { b.setUint32(k * 8, v[0], true); b.setUint32(k * 8 + 4, v[1], true) }
      })
      return new Uint8Array(b.buffer)
    })()
    const e = 2 + i * 12
    ifd.setUint16(e, tag, true)
    ifd.setUint16(e + 2, type, true)
    ifd.setUint32(e + 4, raw.length / size, true)
    if (raw.length <= 4) new Uint8Array(ifd.buffer).set(raw, e + 8)
    else {
      ifd.setUint32(e + 8, data, true)
      chunks.push(raw)
      data += raw.length
    }
  })
  const out = new Uint8Array(data)
  out.set([0x49, 0x49, magic, 0, 8, 0, 0, 0])
  out.set(new Uint8Array(ifd.buffer), head)
  let at = head + ifdSize
  for (const c of chunks) {
    out.set(c, at)
    at += c.length
  }
  return out
}

/** A big-endian opcode list with one WarpRectilinear of `planes` and one FixVignetteRadial. */
function opcodeList(planes, centre, vignette) {
  const warpSize = 4 + planes.length * 48 + 16
  const b = new DataView(new ArrayBuffer(4 + 16 + warpSize + 16 + 56))
  let at = 0
  b.setUint32(at, 2); at += 4
  b.setUint32(at, 1); b.setUint32(at + 4, 0x01030000); b.setUint32(at + 8, 0); b.setUint32(at + 12, warpSize); at += 16
  b.setUint32(at, planes.length); at += 4
  for (const p of planes) for (const v of p) { b.setFloat64(at, v); at += 8 }
  b.setFloat64(at, centre[0]); b.setFloat64(at + 8, centre[1]); at += 16
  b.setUint32(at, 3); b.setUint32(at + 4, 0x01030000); b.setUint32(at + 8, 0); b.setUint32(at + 12, 56); at += 16
  for (const v of [...vignette, ...centre]) { b.setFloat64(at, v); at += 8 }
  return new Uint8Array(b.buffer)
}

test('a DNG’s WarpRectilinear and FixVignetteRadial, its default crop, orientation and EXIF', () => {
  const planes = [[0.98, 0.01, 0, 0, 0, 0], [0.97, 0.012, 0, 0, 0, 0], [0.96, 0.014, 0, 0, 0, 0]]
  const file = tiff([
    { tag: 254, type: 4, values: [0] },
    { tag: 256, type: 4, values: [2000] },
    { tag: 257, type: 4, values: [1500] },
    { tag: 274, type: 3, values: [6] },
    { tag: 33437, type: 5, values: [[17, 10]] },
    { tag: 37382, type: 5, values: [[0xffffffff, 1]] },
    { tag: 37386, type: 5, values: [[453, 100]] },
    { tag: 50719, type: 4, values: [8, 8] },
    { tag: 50720, type: 4, values: [1984, 1484] },
    { tag: 51022, type: 7, bytes: opcodeList(planes, [0.55, 0.48], [0.1, 0, 0, 0, 0]) },
  ])
  const data = readLensData(file)
  assert.deepEqual([data.orientation, data.aperture, data.focalLength, data.distance], [6, 1.7, 4.53, Infinity])
  assert.equal(data.builtIn.kind, 'dng-warp')
  assert.deepEqual(data.builtIn.crop, { x: 8, y: 8, width: 1984, height: 1484 })
  const model = builtInModel(data.builtIn, 1984, 1484)
  // The centre in the cropped image: 0.55·2000 − 8, 0.48·1500 − 8.
  assert.deepEqual(model.centre, [1092, 712])
  assert.ok(model.chromaticAberration && model.vignetting)
  // At the farthest corner of the whole area the green plane's polynomial is kr0 + kr1.
  const reach = Math.hypot(1100, 780)
  assert.ok(Math.abs(model.source(1, reach) - reach * 0.982) < 1e-9)
  assert.ok(Math.abs(model.attenuation(reach) - 1 / 1.1) < 1e-12)
})

test('a RW2’s tag 0x0119 is read as sixteen int16 words, under its own magic', () => {
  const words = [-5880, 4737, 139, 644, -69, -600, 563, -11263, -423, 590, 434, -45, 3240, 1090, 19858, -10069]
  const file = tiff([{ tag: 0x0119, type: 8, values: words }, { tag: 271, type: 2, bytes: new Uint8Array([80, 0]) }], 0x55)
  const data = readLensData(file)
  assert.deepEqual(data.builtIn, { kind: 'rw2-distortion', words })
  assert.equal(data.make, 'P')
  assert.ok(builtInModel(data.builtIn, 5184, 3888).distortion)
})

test('a RW2 whose tag 0x0119 switches no correction on carries no built-in correction', () => {
  // A lens that reports none (an adapted or manual one) leaves the tag with its enable bits clear.
  const words = [-5880, 4737, 139, 644, -69, -600, 563, -11264, -423, 590, 434, -45, 3240, 1090, 19858, -10069]
  assert.equal(words[7] & 0xf, 0)
  const file = tiff([{ tag: 0x0119, type: 8, values: words }, { tag: 271, type: 2, bytes: new Uint8Array([80, 0]) }], 0x55)
  assert.equal(readLensData(file).builtIn, null)
})

test('a file with no lens data, and not a TIFF at all, give none', () => {
  assert.equal(readLensData(tiff([{ tag: 274, type: 3, values: [1] }])).builtIn, null)
  assert.equal(readLensData(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])).builtIn, null)
})
