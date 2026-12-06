// The Lensfun converter (convert.mjs) on a small database of our own, and, when this machine has a
// copy of Lensfun's data, on that. Run: node --test engine/tools/lensfun/
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { LICENCE, LensfunDataError, MODELS, convertDatabase, convertFolder, licenceNotice, makerSlug, parseXML } from './convert.mjs'

const COMMIT = 'a'.repeat(40)
const here = dirname(fileURLToPath(import.meta.url))

// Invented makers, lenses and numbers in Lensfun's format.
const MOUNTS = `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE lensdatabase SYSTEM "lensfun-database.dtd">
<lensdatabase version="2">
  <!-- mounts -->
  <mount><name>Acme A</name><compat>Acme Old</compat></mount>
  <mount><name>Acme Old</name></mount>
</lensdatabase>`

const ACME = `<lensdatabase version="2">
  <camera>
    <maker>Acme Optical Co.</maker>
    <maker lang="en">Acme</maker>
    <model>Acme Model 1</model>
    <model lang="en">Model 1</model>
    <mount>Acme A</mount>
    <cropfactor>1.5</cropfactor>
  </camera>
  <lens>
    <maker>Acme</maker>
    <model>Acme 10-20mm f/4 &amp; more</model>
    <mount>Acme A</mount>
    <cropfactor>1.5</cropfactor>
    <aspect-ratio>4:3</aspect-ratio>
    <calibration>
      <distortion model="ptlens" focal="20" a="0.01" b="-0.02" c="0.003"/>
      <distortion model="ptlens" focal="10" a="0.02" b="-0.05"/>
      <distortion model="poly3" focal="15" k1="-0.01"/>
      <tca model="poly3" focal="10" vr="1.0002" br="0.0001"/>
      <tca model="linear" focal="20" kb="0.9995"/>
      <tca model="acm" focal="20" alpha0="1"/>
      <vignetting model="pa" focal="10" aperture="4" distance="1000" k1="-0.5" k2="0.2" k3="-0.1"/>
      <vignetting model="none" focal="20" aperture="4" distance="1000"/>
    </calibration>
  </lens>
  <lens>
    <maker>Acme</maker>
    <model>Acme 10-20mm f/4 &amp; more</model>
    <mount>Acme Old</mount>
    <mount>Acme A</mount>
    <cropfactor>1.0</cropfactor>
    <calibration>
      <distortion model="poly5" focal="12" k1="0.01" k2="-0.001"/>
    </calibration>
  </lens>
  <lens>
    <maker>Acme</maker>
    <model>Acme Uncalibrated 50mm</model>
    <mount>Acme A</mount>
  </lens>
</lensdatabase>`

const BETA = `<lensdatabase version="2">
  <lens>
    <maker>Bêta Labs</maker>
    <model>Bêta 35mm</model>
    <model lang="de">Bêta 35 mm</model>
    <mount>Acme A</mount>
    <type>fisheye</type>
    <center x="0.01" y="-0.02"/>
    <focal value="35"/>
    <calibration>
      <vignetting model="pa" focal="35" aperture="2" distance="10" k1="-0.3" k2="0" k3="0"/>
    </calibration>
  </lens>
</lensdatabase>`

const FILES = [
  { name: 'mounts.xml', text: MOUNTS },
  { name: 'acme.xml', text: ACME },
  { name: 'beta.xml', text: BETA },
]

test('the XML reader: entities, comments, declarations, empty elements; anything else refused', () => {
  const root = parseXML('<?xml version="1.0"?><!DOCTYPE a SYSTEM "a.dtd"><a x="1 &lt; 2"><!-- no --><b/><c lang="en"> &#x41;&#66;&amp; </c></a>')
  assert.equal(root.attributes.x, '1 < 2')
  assert.deepEqual(root.children.map((c) => [c.name, c.text, c.attributes]), [['b', '', {}], ['c', 'AB&', { lang: 'en' }]])
  for (const bad of ['<a><b></a>', '<a><![CDATA[x]]></a>', '<a x=1/>', '<a>&nbsp;</a>', '<a/><b/>', '<a x="1" x="2"/>', '<a>', '<!DOCTYPE a [<!ENTITY e "x">]><a/>']) {
    assert.throws(() => parseXML(bad), LensfunDataError, bad)
  }
})

test('lenses: Lensfun’s defaults filled in, terms in MODELS’ order, unknown models counted and left out', () => {
  const { index, makers } = convertDatabase(FILES, { commit: COMMIT })
  const acme = makers.get('lenses/acme.json')
  assert.deepEqual(acme.lenses.map((l) => l.model), ['Acme 10-20mm f/4 & more'])
  const [zoom] = acme.lenses
  // One lens from both <lens> entries: their mounts, and a calibration set per crop factor, smallest first.
  assert.deepEqual(zoom.mounts, ['Acme A', 'Acme Old'])
  assert.deepEqual(zoom.calibrations.map((s) => [s.cropFactor, s.aspectRatio]), [[1, 1.5], [1.5, 4 / 3]])
  assert.equal(zoom.cropFactor, 1)
  assert.deepEqual(zoom.focal, [10, 20])
  const apsc = zoom.calibrations[1]
  // Lensfun's order kept: it takes the first entry's model.
  assert.deepEqual(apsc.distortion, [
    { model: 'ptlens', focal: 20, terms: [0.01, -0.02, 0.003] },
    { model: 'ptlens', focal: 10, terms: [0.02, -0.05, 0] },
    { model: 'poly3', focal: 15, terms: [-0.01] },
  ])
  assert.deepEqual(Object.keys(MODELS.tca.poly3), ['vr', 'vb', 'cr', 'cb', 'br', 'bb'])
  assert.deepEqual(apsc.tca, [
    { model: 'poly3', focal: 10, terms: [1.0002, 1, 0, 0, 0.0001, 0] },
    { model: 'linear', focal: 20, terms: [1, 0.9995] },
  ])
  assert.deepEqual(apsc.vignetting, [{ model: 'pa', focal: 10, aperture: 4, distance: 1000, terms: [-0.5, 0.2, -0.1] }])
  assert.deepEqual(index.skipped, { 'lens without calibration': 1, 'tca acm': 1 })
  assert.equal(index.lenses, 2)
})

test('a lens’s name in other languages, its type, centre and stated focal length', () => {
  const [beta] = convertDatabase(FILES, { commit: COMMIT }).makers.get('lenses/beta-labs.json').lenses
  assert.equal(beta.maker, 'Bêta Labs')
  assert.deepEqual(beta.localised, { de: { maker: 'Bêta Labs', model: 'Bêta 35 mm' } })
  assert.equal(beta.type, 'fisheye')
  assert.deepEqual(beta.centre, [0.01, -0.02])
  assert.deepEqual(beta.focal, [35, 35])
  assert.deepEqual(beta.calibrations[0].aspectRatio, 1.5)
})

test('index and cameras: makers with their files and counts, the pin and the licence; mounts with compat', () => {
  const { index, cameras } = convertDatabase(FILES, { commit: COMMIT })
  assert.deepEqual(index.makers, [
    { maker: 'Acme', file: 'lenses/acme.json', lenses: 1 },
    { maker: 'Bêta Labs', file: 'lenses/beta-labs.json', lenses: 1 },
  ])
  assert.equal(index.source.commit, COMMIT)
  assert.equal(index.licence, LICENCE)
  assert.deepEqual(cameras.cameras, [
    { maker: 'Acme Optical Co.', model: 'Acme Model 1', mount: 'Acme A', cropFactor: 1.5, localised: { en: { maker: 'Acme', model: 'Model 1' } } },
  ])
  assert.deepEqual(cameras.mounts, [
    { name: 'Acme A', compat: ['Acme Old'] },
    { name: 'Acme Old', compat: [] },
  ])
})

test('the output does not depend on the order the files are read in', () => {
  const a = convertDatabase(FILES, { commit: COMMIT }), b = convertDatabase([...FILES].reverse(), { commit: COMMIT })
  assert.equal(JSON.stringify([a.index, a.cameras, [...a.makers]]), JSON.stringify([b.index, b.cameras, [...b.makers]]))
})

test('makers’ file names: lower case, a hyphen for anything else; colliding names numbered', () => {
  assert.equal(makerSlug('Carl Zeiss'), 'carl-zeiss')
  assert.equal(makerSlug('Зенит'), '417-435-43d-438-442')
  const lens = (maker) => `<lens><maker>${maker}</maker><model>X</model><mount>M</mount><calibration><distortion model="poly3" focal="1" k1="0"/></calibration></lens>`
  const { index } = convertDatabase([{ name: 'a.xml', text: `<lensdatabase>${lens('NIKON CORP')}${lens('Nikon Corp')}</lensdatabase>` }], { commit: COMMIT })
  assert.deepEqual(index.makers.map((m) => m.file), ['lenses/nikon-corp.json', 'lenses/nikon-corp-2.json'])
})

test('bad data is refused, naming the file', () => {
  const refuse = (text) => assert.throws(() => convertDatabase([{ name: 'bad.xml', text }], { commit: COMMIT }), (e) => e instanceof LensfunDataError && e.message.includes('bad.xml'))
  refuse('<lensdatabase><lens><maker>A</maker><model>B</model><mount>M</mount><calibration><distortion model="poly3" focal="x"/></calibration></lens></lensdatabase>')
  refuse('<lensdatabase><lens><maker>A</maker><model>B</model><mount>M</mount><calibration><distortion model="poly3" focal="1" q="2"/></calibration></lens></lensdatabase>')
  refuse('<lensdatabase><lens><maker>A</maker><model>B</model></lens></lensdatabase>')
  refuse('<notlensfun/>')
  assert.throws(() => convertDatabase(FILES, { commit: 'main' }), LensfunDataError)
})

test('the command writes the files and the notice, into an empty folder only', () => {
  const scratch = mkdtempSync(join(tmpdir(), 'lensfun-convert-test-'))
  const db = join(scratch, 'db'), out = join(scratch, 'out'), licence = join(scratch, 'cc-by-sa-3.0.txt')
  mkdirSync(db)
  for (const { name, text } of FILES) writeFileSync(join(db, name), text)
  writeFileSync(licence, 'The licence text.\n')
  const run = () => spawnSync(process.execPath, [join(here, 'convert.mjs'), '--db', db, '--commit', COMMIT, '--out', out, '--licence', licence], { encoding: 'utf8' })
  const first = run()
  assert.equal(first.status, 0, first.stderr)
  assert.deepEqual(readdirSync(out).sort(), ['LENSFUN-DATA-LICENSE.txt', 'cameras.json', 'index.json', 'lenses'])
  assert.deepEqual(readdirSync(join(out, 'lenses')).sort(), ['acme.json', 'beta-labs.json'])
  assert.deepEqual(JSON.parse(readFileSync(join(out, 'index.json'), 'utf8')), convertDatabase(FILES, { commit: COMMIT }).index)
  assert.equal(readFileSync(join(out, 'LENSFUN-DATA-LICENSE.txt'), 'utf8'), licenceNotice(COMMIT, 'The licence text.\n'))
  assert.ok(licenceNotice(COMMIT, null).includes(COMMIT) && licenceNotice(COMMIT, null).includes(LICENCE.url))
  const again = run()
  assert.equal(again.status, 1)
  assert.match(again.stderr, /not empty/)
})

// Lensfun's own data where a copy of it is on this machine (IMMICH_LENSFUN_DB, or LightCraft's).
const realDB = process.env.IMMICH_LENSFUN_DB ?? join(homedir(), 'Library/Application Support/LightCraft/lensfun')

test('Lensfun’s own database converts, to a plausible catalogue', { skip: !existsSync(realDB) && `no Lensfun data at ${realDB}` }, () => {
  const files = readdirSync(realDB)
    .filter((name) => name.endsWith('.xml'))
    .map((name) => ({ name, text: readFileSync(join(realDB, name), 'utf8') }))
  const { index, cameras, makers } = convertDatabase(files, { commit: COMMIT })
  assert.ok(index.lenses > 1000 && index.makers.length > 50, `${index.lenses} lenses, ${index.makers.length} makers`)
  assert.ok(cameras.cameras.length > 800 && cameras.mounts.length > 30)
  assert.deepEqual(Object.keys(index.skipped).filter((k) => k !== 'lens without calibration'), [])
  assert.equal(index.makers.reduce((n, m) => n + m.lenses, 0), index.lenses)
  for (const { lenses } of makers.values()) {
    for (const lens of lenses) assert.ok(lens.calibrations.length > 0 && lens.mounts.length > 0, lens.model)
  }
})
