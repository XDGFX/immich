// The profiles folder as immich-render reads it (camera-profiles.mjs), on profiles written by the
// test (synthetic-profiles.mjs): what a DCP and a look say, which camera they match, the blob they
// make, and refusals of hostile or truncated files within bounded work.
// Run: node --test engine/render/*.test.mjs
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { deflateSync } from 'node:zlib'
import {
  LIMITS,
  ProfileFileError,
  createProfileStore,
  dcpIdentity,
  decodeBigTable,
  parseDCP,
  parseLookTable,
  parseLookXMP,
  profileBlob,
} from './camera-profiles.mjs'
import { encodeBigTable, lookTableStream, syntheticDCP, syntheticLookXMP, uniformTable } from './synthetic-profiles.mjs'

const scratch = mkdtempSync(join(tmpdir(), 'camera-profiles-test-'))
const CM_A = [0.9, -0.3, -0.05, -0.4, 1.2, 0.2, -0.05, 0.12, 0.6]
const CM_D65 = [0.8, -0.25, -0.06, -0.35, 1.15, 0.22, -0.04, 0.1, 0.55]
const FM = [0.6, 0.25, 0.1, 0.27, 0.7, 0.03, 0.05, 0.0, 0.78]
const hsm = (shift) => ({ ...uniformTable(6, 3, 1, [shift, 1, 1]) })
const fullDCP = (options = {}) =>
  syntheticDCP({
    colorMatrix1: CM_A,
    colorMatrix2: CM_D65,
    forwardMatrix1: FM,
    forwardMatrix2: FM,
    hueSatMap: { ...hsm(10), data1: hsm(10).data, data2: hsm(-10).data },
    lookTable: uniformTable(4, 2, 3, [5, 1.1, 0.9]),
    ...options,
  })
const close = (actual, expected, tolerance = 1e-6) =>
  expected.forEach((v, i) => assert.ok(Math.abs(actual[i] - v) <= tolerance, `${i}: ${actual[i]} against ${v}`))

test('a DCP reads back as written, in either byte order', () => {
  for (const bigEndian of [false, true]) {
    const dcp = parseDCP(fullDCP({ bigEndian, baselineExposureOffset: 0.5 }))
    assert.equal(dcp.cameraModel, 'Test Camera')
    assert.equal(dcp.profileName, 'Adobe Standard')
    assert.deepEqual([dcp.illuminant1, dcp.illuminant2], [17, 21])
    close(dcp.colorMatrix1, CM_A)
    close(dcp.forwardMatrix2, FM)
    assert.equal(dcp.baselineExposureOffset, 0.5)
    assert.deepEqual([dcp.hueSatMap.hue, dcp.hueSatMap.sat, dcp.hueSatMap.val], [6, 3, 1])
    assert.equal(dcp.hueSatMap.data[1][0], -10)
    assert.deepEqual([...dcp.lookTable.data[0].slice(0, 3)].map((v) => Math.fround(v)), [5, Math.fround(1.1), Math.fround(0.9)])
  }
})

test('a DCP header alone says which camera and profile it is', () => {
  const bytes = fullDCP({ cameraModel: 'Maker Model X' })
  assert.deepEqual(dcpIdentity(bytes), { cameraModel: 'Maker Model X', profileName: 'Adobe Standard' })
  // From a first read too short for the strings: how far to read.
  const first = bytes.subarray(0, 8 + 2 + 12 * 14)
  assert.ok(dcpIdentity(first, bytes.length).needs > first.length)
})

test('a look reads back as written, and its big table round-trips', () => {
  const table = uniformTable(4, 3, 2, [12, 0.8, 1.05])
  const look = parseLookXMP(syntheticLookXMP({ table, cameraModelRestriction: 'Test Camera' }))
  assert.equal(look.name, 'Adobe Color')
  assert.equal(look.cameraProfile, 'Adobe Standard')
  assert.equal(look.cameraModelRestriction, 'Test Camera')
  assert.deepEqual([look.lookTable.hue, look.lookTable.sat, look.lookTable.val], [4, 3, 2])
  close(look.lookTable.data[0], table.data)
  const raw = lookTableStream(table)
  assert.deepEqual(decodeBigTable(encodeBigTable(raw)), raw)
})

test('the blob is the DCP’s HueSatMap pair, its exposure offset, its LookTable, then the look’s', () => {
  const dcp = parseDCP(fullDCP({ baselineExposureOffset: -1 }))
  const look = parseLookXMP(syntheticLookXMP({ table: uniformTable(4, 3, 2, [1, 1, 1]) }))
  const blob = profileBlob(dcp, look)
  assert.equal(blob.toString('latin1', 0, 4), 'IMCP')
  assert.equal(blob.readUInt32LE(4), 1)
  assert.deepEqual([blob.readDoubleLE(12), blob.readDoubleLE(20)], [2856, 6504])
  let at = 28 + 36 * 8
  const steps = blob.readUInt32LE(at)
  at += 4
  const kinds = []
  for (let k = 0; k < steps; k++) {
    const kind = blob.readUInt32LE(at)
    kinds.push(kind)
    at += 4
    if (kind === 2) {
      assert.equal(blob.readFloatLE(at), 0.5)
      at += 4
      continue
    }
    const [hue, sat, val] = [0, 4, 8].map((o) => blob.readUInt32LE(at + o))
    at += 16 + hue * sat * val * 12 * (kind === 0 ? 2 : 1)
  }
  assert.deepEqual(kinds, [0, 2, 1, 1])
  assert.equal(blob.readUInt32LE(at), 0, 'no sRGB tables, so no encoding samples')
  assert.equal(at + 4, blob.length)
})

test('a truncated DCP is refused at every length, never read past its end', () => {
  const bytes = fullDCP()
  for (let length = 0; length < bytes.length; length++)
    assert.throws(() => parseDCP(bytes.subarray(0, length)), ProfileFileError, `length ${length}`)
})

test('hostile DCPs are refused within bounded work', () => {
  const bytes = fullDCP()
  const started = performance.now()
  const variant = (edit) => {
    const copy = Buffer.from(bytes)
    edit(copy)
    return copy
  }
  const cases = {
    'an IFD claiming 65535 entries': variant((b) => b.writeUInt16LE(65535, 8)),
    'an IFD offset past the end': variant((b) => b.writeUInt32LE(0x7fffffff, 4)),
    'a tag offset past the end': variant((b) => b.writeUInt32LE(0xfffffff0, 8 + 2 + 2 * 12 + 8)),
    'a zero denominator': variant((b) => {
      // ColorMatrix1's last rational: its tag's data offset, then eight bytes a value.
      for (let i = 0, n = b.readUInt16LE(8); i < n; i++)
        if (b.readUInt16LE(10 + i * 12) === 0xc621) b.writeInt32LE(0, b.readUInt32LE(10 + i * 12 + 8) + 8 * 8 + 4)
    }),
    'table divisions beyond the limit': syntheticDCP({ colorMatrix1: CM_A, lookTable: { hue: 360, sat: 256, val: 256, data: [0, 1, 1] } }),
    'a table entry out of range': syntheticDCP({ colorMatrix1: CM_A, lookTable: uniformTable(2, 2, 1, [720, 1, 1]) }),
    'a hue division of 0': syntheticDCP({ colorMatrix1: CM_A, lookTable: { hue: 0, sat: 2, val: 1, data: [] } }),
    'a four-colour matrix': syntheticDCP({ colorMatrix1: [...CM_A, 0, 0, 0] }),
    'not a DCP': Buffer.from('II*\0garbage-garbage'),
    'larger than any DCP': Buffer.alloc(LIMITS.dcpBytes + 1, 'IIRC'),
  }
  for (const [label, hostile] of Object.entries(cases)) assert.throws(() => parseDCP(hostile), ProfileFileError, label)
  assert.ok(performance.now() - started < 1000, 'all refused within a second')
})

test('hostile looks are refused within bounded work', () => {
  const started = performance.now()
  const bomb = Buffer.alloc(4)
  bomb.writeUInt32LE(64 << 20)
  const text = (bytes) => {
    let out = ''
    const alphabet = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ.-:+=^!/*?`\'|()[]{}@%$#'
    for (let i = 0; i < bytes.length; i += 4) {
      let value = 0
      for (let k = Math.min(3, bytes.length - i - 1); k >= 0; k--) value = value * 256 + bytes[i + k]
      for (let k = 0; k <= Math.min(4, bytes.length - i); k++) (out += alphabet[value % 85]), (value = Math.floor(value / 85))
    }
    return out
  }
  const cases = {
    'a character outside the alphabet': 'abc~e',
    'a table that does not inflate': text(Buffer.from([16, 0, 0, 0, 1, 2, 3, 4, 5])),
    'a stated length over the limit': text(Buffer.concat([bomb, deflateSync(Buffer.alloc(16))])),
    'more output than stated (a bomb)': text(Buffer.concat([Buffer.from([16, 0, 0, 0]), deflateSync(Buffer.alloc(LIMITS.tableBytes + 1))])),
  }
  for (const [label, encoded] of Object.entries(cases))
    assert.throws(() => parseLookXMP(syntheticLookXMP({ encodedTable: encoded })), ProfileFileError, label)
  // A stream that says more entries than it holds.
  const short = lookTableStream(uniformTable(4, 3, 2, [0, 1, 1])).subarray(0, 100)
  assert.throws(() => parseLookTable(short), ProfileFileError)
  assert.throws(() => parseLookXMP('<x crs:PresetType="Normal"/>'), ProfileFileError)
  assert.ok(performance.now() - started < 2000, 'all refused within two seconds')
})

/** A profiles folder laid out as Camera Raw's, or flat, from files the test names. */
function folder(name, files) {
  const root = join(scratch, name)
  for (const [path, bytes] of Object.entries(files)) {
    mkdirSync(join(root, path, '..'), { recursive: true })
    writeFileSync(join(root, path), bytes)
  }
  return root
}

test('a camera gets Adobe Standard from its DCP and Adobe Color from the look, matched by what the files say', async () => {
  const look = syntheticLookXMP({ table: uniformTable(4, 3, 2, [2, 1, 1]) })
  const root = folder('matched', {
    // Named for another camera: the tags, not the name, decide.
    'CameraProfiles/Adobe Standard/Other Camera Adobe Standard.dcp': fullDCP({ cameraModel: 'Test Camera' }),
    'CameraProfiles/Adobe Standard/Test Camera v2.dcp': fullDCP({ cameraModel: 'Test Camera', profileName: 'Adobe Standard v2' }),
    'CameraProfiles/Camera/Test Camera Vivid.dcp': fullDCP({ cameraModel: 'Test Camera', profileName: 'Camera Vivid' }),
    'CameraProfiles/Adobe Standard/Second Camera Adobe Standard.dcp': fullDCP({ cameraModel: 'Second Camera' }),
    'Settings/Adobe/Profiles/Adobe Raw/Adobe Color.xmp': look,
    'Settings/Adobe/Profiles/Adobe Raw/Adobe Vivid.xmp': syntheticLookXMP({ name: 'Adobe Vivid', table: uniformTable(4, 3, 2, [0, 1, 1]) }),
  })
  const store = createProfileStore(root)
  assert.deepEqual(await store.available('Test Camera'), ['Adobe Standard', 'Adobe Color'])
  assert.deepEqual(await store.available('Third Camera'), [])
  assert.deepEqual(await store.available(''), [])
  const expected = profileBlob(parseDCP(fullDCP({ cameraModel: 'Test Camera' })), parseLookXMP(look))
  assert.deepEqual(await store.blob('Test Camera', 'Adobe Color'), expected)
  assert.equal(await store.blob('Test Camera', 'Adobe Vivid'), null)
})

test('no folder, a truncated DCP, a look for another camera or a link out of the folder: no profile', async () => {
  assert.deepEqual(await createProfileStore(join(scratch, 'missing')).available('Test Camera'), [])
  const outside = folder('outside', { 'Linked.dcp': fullDCP({ cameraModel: 'Linked Camera' }) })
  const root = folder('refused', {
    'Truncated.dcp': fullDCP({ cameraModel: 'Truncated Camera' }).subarray(0, 300),
    'Fine.dcp': fullDCP({ cameraModel: 'Fine Camera' }),
    'Adobe Color.xmp': syntheticLookXMP({ table: uniformTable(4, 3, 2, [0, 1, 1]), cameraModelRestriction: 'Another Camera' }),
  })
  symlinkSync(join(outside, 'Linked.dcp'), join(root, 'Linked.dcp'))
  const store = createProfileStore(root)
  assert.deepEqual(await store.available('Truncated Camera'), [])
  assert.deepEqual(await store.available('Fine Camera'), ['Adobe Standard'])
  assert.deepEqual(await store.available('Linked Camera'), [])
})

test('a profile the engine would refuse is not offered: a singular ColorMatrix, a zeroed ForwardMatrix2', async () => {
  const root = folder('unrenderable', {
    'Singular.dcp': fullDCP({ cameraModel: 'Singular Camera', colorMatrix2: [1, 2, 3, 2, 4, 6, 0, 0, 1] }),
    'Zeroed.dcp': fullDCP({ cameraModel: 'Zeroed Camera', forwardMatrix2: new Array(9).fill(0) }),
    'Fine.dcp': fullDCP({ cameraModel: 'Fine Camera' }),
  })
  const store = createProfileStore(root)
  assert.deepEqual(await store.available('Singular Camera'), [])
  assert.deepEqual(await store.available('Zeroed Camera'), [])
  assert.equal(await store.blob('Zeroed Camera', 'Adobe Standard'), null)
  assert.deepEqual(await store.available('Fine Camera'), ['Adobe Standard'])
  assert.throws(() => profileBlob(parseDCP(fullDCP({ forwardMatrix2: new Array(9).fill(0) }))), ProfileFileError)
})
