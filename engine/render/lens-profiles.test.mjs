// The .lcp parser and the lens profiles folder, on synthetic profiles (synthetic-lens-profiles.mjs).
// Run: node --test engine/render/
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { LensProfileError, createLensProfileStore, lcpIdentity, parseLCP, readLensProfileBlob, sameLens } from './lens-profiles.mjs'
import { syntheticLCP } from './synthetic-lens-profiles.mjs'

const calibrations = [
  {
    focalLength: 18,
    apertureValue: 4, // APEX: f/4
    distance: 0.5,
    sensorFormatFactor: 1.5,
    perspective: { focalLengthX: 0.75, centre: [0.51, 0.49], radial: [-0.08, 0.01, -0.002], tangential: [0.001, -0.001] },
    chromaticGreen: { focalLengthX: 0.75, radial: [-0.079, 0, 0] },
    chromaticRedGreen: { scale: 1.0012, radial: [0.0003, 0, 0] },
    chromaticBlueGreen: { scale: 0.9991, radial: [-0.0002, 0, 0] },
    vignette: { focalLengthX: 0.75, params: [-0.5, 0.2, -0.05] },
  },
  { focalLength: 55, apertureValue: 5, distance: 3, perspective: { radial: [0.01, 0, 0] } },
]

test('a profile reads the same written either way XMP writes a struct, with ApertureValue from APEX to an f-number', () => {
  for (const style of ['attributes', 'elements']) {
    const lcp = parseLCP(syntheticLCP({ style, lens: 'Lens A', cameraMake: 'Maker', cameraModel: 'Body', alternateLensNames: ['Lens A Alt'], entries: calibrations }))
    assert.equal(lcp.model, 'Lens A', style)
    assert.deepEqual(lcp.lensNames, ['Lens A', 'Lens A Alt'], style)
    assert.deepEqual([lcp.cameraMake, lcp.cameraModel, lcp.cameraRawProfile], ['Maker', 'Body', true], style)
    const [a, b] = lcp.entries
    assert.deepEqual(
      [a.focalLength, a.aperture, a.distance, a.sensorFormatFactor, b.aperture],
      [18, 4, 0.5, 1.5, 2 ** 2.5],
      style,
    )
    assert.deepEqual(a.perspective, { focalLengthX: 0.75, focalLengthY: 0.75, centre: [0.51, 0.49], radial: [-0.08, 0.01, -0.002] }, style)
    assert.deepEqual(a.chromaticGreen.radial, [-0.079, 0, 0], style)
    assert.deepEqual([a.chromaticRedGreen.scale, a.chromaticRedGreen.radial], [1.0012, [0.0003, 0, 0]], style)
    assert.deepEqual([a.chromaticBlueGreen.scale, a.chromaticBlueGreen.radial], [0.9991, [-0.0002, 0, 0]], style)
    assert.deepEqual(a.vignette.params, [-0.5, 0.2, -0.05], style)
    // A model the file leaves without a focal length or centre says so; adobeModel supplies them.
    assert.deepEqual([b.perspective.focalLengthX, b.perspective.centre, b.vignette], [null, [0.5, 0.5], undefined], style)
  }
})

test('the identity read from a file’s head agrees with its parse', () => {
  const text = syntheticLCP({ lens: 'Lens B', alternateLensNames: ['Other Name'], cameraRawProfile: false, entries: calibrations })
  const { profileName, model, lensNames, cameraMake, cameraModel, cameraRawProfile } = parseLCP(text)
  assert.deepEqual(lcpIdentity(text), { profileName, model, lensNames, cameraMake, cameraModel, cameraRawProfile })
  assert.equal(lcpIdentity('<x:xmpmeta/>'), null)
})

test('a fisheye profile, a calibration without a model, and malformed text are refused', () => {
  const fisheye = syntheticLCP({ entries: [{ focalLength: 8, fisheye: { focalLengthX: 0.3, radial: [0.01, 0] } }] })
  assert.throws(() => parseLCP(fisheye), (e) => e instanceof LensProfileError && /fisheye/.test(e.message))
  const good = syntheticLCP({ entries: calibrations })
  const refusals = {
    'cut short': good.slice(0, good.length / 2),
    'not a lens profile': '<x:xmpmeta xmlns:x="adobe:ns:meta/"></x:xmpmeta>',
    'no PerspectiveModel': good.replace(/<stCamera:PerspectiveModel[\s\S]*?<\/stCamera:PerspectiveModel>|<stCamera:PerspectiveModel[^>]*\/>/g, ''),
    'a coefficient that is not a number': good.replace('RadialDistortParam1="-0.08"', 'RadialDistortParam1="NaN"'),
    'mismatched tags': good.replace('</rdf:Seq>', '</rdf:Bag>'),
  }
  for (const [what, text] of Object.entries(refusals)) assert.throws(() => parseLCP(text), LensProfileError, what)
})

test('an EXIF lens name matches a profile’s names as words', () => {
  const names = ['Maker AF-S 18-55mm f/3.5-5.6G']
  assert.ok(sameLens('MAKER AF-S 18-55mm f/3.5-5.6G', names))
  assert.ok(sameLens('Maker AF S 18.0-55.0 mm f3.5-5.6G', names))
  assert.ok(!sameLens('Maker AF-S 18-140mm f/3.5-5.6G', names))
  assert.ok(!sameLens(null, names))
})

// A profiles folder laid out as Camera Raw's: LensProfiles/1.0/<lens maker>/<file>.
const scratch = mkdtempSync(join(tmpdir(), 'lens-profiles-test-'))
const root = join(scratch, 'CameraRaw')
const files = {
  'LensProfiles/1.0/Maker/Maker Zoom - RAW.lcp': syntheticLCP({ lens: 'Maker Zoom', cameraMake: 'Maker', cameraModel: 'Maker Body One', entries: calibrations }),
  'LensProfiles/1.0/Maker/Maker Zoom (Body Two) - RAW.lcp': syntheticLCP({ lens: 'Maker Zoom', profileName: 'Zoom on Two', cameraMake: 'Maker', cameraModel: 'Maker Body Two', entries: calibrations }),
  'LensProfiles/1.0/Maker/Maker Zoom.lcp': syntheticLCP({ lens: 'Maker Zoom', profileName: 'Zoom JPEG', cameraRawProfile: false, entries: calibrations }),
  'LensProfiles/1.0/Third/Third Prime - RAW.lcp': syntheticLCP({ lens: 'Third Prime', entries: [calibrations[1]] }),
  'LensProfiles/1.0/Third/Fisheye - RAW.lcp': syntheticLCP({ lens: 'Third Fisheye', entries: [{ focalLength: 8, fisheye: { radial: [0, 0] } }] }),
  'LensProfiles/1.0/Third/Not a profile.lcp': 'not XML',
  'CameraProfiles/Adobe Standard/Camera.dcp': 'not a lens profile',
}
for (const [path, text] of Object.entries(files)) {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), text)
}
const md5 = (text) => createHash('md5').update(text).digest('hex').toUpperCase()
const outside = join(scratch, 'Outside - RAW.lcp')
writeFileSync(outside, syntheticLCP({ lens: 'Outside Lens', entries: calibrations }))
symlinkSync(outside, join(root, 'LensProfiles/1.0/Third/Linked - RAW.lcp'))

test('the store lists every lens profile in the folder but fisheyes, its MD5 digest and lens maker, and follows no link', async () => {
  const listed = await createLensProfileStore(root).list()
  assert.deepEqual(
    listed.map((p) => [p.file, p.maker, p.digest]).sort(),
    [
      ['Maker Zoom (Body Two) - RAW.lcp', 'Maker', md5(files['LensProfiles/1.0/Maker/Maker Zoom (Body Two) - RAW.lcp'])],
      ['Maker Zoom - RAW.lcp', 'Maker', md5(files['LensProfiles/1.0/Maker/Maker Zoom - RAW.lcp'])],
      ['Maker Zoom.lcp', 'Maker', md5(files['LensProfiles/1.0/Maker/Maker Zoom.lcp'])],
      ['Third Prime - RAW.lcp', 'Third', md5(files['LensProfiles/1.0/Third/Third Prime - RAW.lcp'])],
    ],
  )
})

test('a profile is found by digest first, in either case, then by file name', async () => {
  const store = createLensProfileStore(root)
  const zoom = md5(files['LensProfiles/1.0/Maker/Maker Zoom - RAW.lcp'])
  assert.equal((await store.find({ digest: zoom.toLowerCase() })).file, 'Maker Zoom - RAW.lcp')
  assert.equal((await store.find({ digest: zoom, file: 'Third Prime - RAW.lcp' })).file, 'Maker Zoom - RAW.lcp', 'the digest wins')
  assert.equal((await store.find({ digest: '0'.repeat(32), file: 'Third Prime - RAW.lcp' })).file, 'Third Prime - RAW.lcp', 'an unknown digest falls to the name')
  assert.equal(await store.find({ digest: '0'.repeat(32), file: 'Missing.lcp' }), null)
  const blob = await store.blob({ digest: zoom })
  assert.deepEqual(readLensProfileBlob(blob).entries[0].perspective.radial, [-0.08, 0.01, -0.002])
  assert.equal(await store.blob({ file: 'Fisheye - RAW.lcp' }), null, 'a fisheye has no blob')
})

test('a profile added to the folder is seen once the scan is older than its limit', async () => {
  let clock = 0
  const folder = join(scratch, 'Rescan')
  mkdirSync(folder)
  const store = createLensProfileStore(folder, { maxAgeMs: 1000, now: () => clock })
  assert.deepEqual(await store.list(), [])
  writeFileSync(join(folder, 'New - RAW.lcp'), syntheticLCP({ lens: 'New Lens', entries: calibrations }))
  clock = 1000
  assert.deepEqual(await store.list(), [])
  clock = 1001
  assert.deepEqual((await store.list()).map((p) => p.model), ['New Lens'])
})

test('matching profiles name the lens, fit raw or not, and come from this camera when one does; they are listed first', async () => {
  const store = createLensProfileStore(root)
  const names = async (query) => (await store.matching(query)).map((p) => [p.name, p.matches])
  const zoom = { cameraMake: 'MAKER CORPORATION', lensModel: 'Maker Zoom', raw: true }
  assert.deepEqual((await names({ ...zoom, cameraModel: 'MAKER Body Two' })).slice(0, 4), [
    ['Zoom on Two', true],
    ['Test (Maker Zoom)', false],
    ['Zoom JPEG', false],
    ['Test (Third Prime)', false],
  ])
  // No profile for this body: the lens's raw profiles from other bodies match.
  assert.deepEqual((await names({ ...zoom, cameraModel: 'Body Three' })).slice(0, 3), [
    ['Test (Maker Zoom)', true],
    ['Zoom on Two', true],
    ['Zoom JPEG', false],
  ])
  assert.deepEqual((await names({ ...zoom, cameraModel: 'Body Three', raw: false }))[0], ['Zoom JPEG', true])
  assert.equal((await store.matching({ lensModel: 'Unknown' })).filter((p) => p.matches).length, 0)
})
