#!/usr/bin/env node
// Golden renders per process version (ADR 0002), rendered by the Linux host library (engine/README.md,
// "Golden renders"). The PNGs stay outside git, in the fixtures directory's cache; the repository
// keeps engine/goldens/pv<N>.json (the set: originals, requests, sizes) and a record per golden in
// engine/goldens/records/pv<N>/ (scripts/golden-record.mjs: how it was rendered, the exact hash of
// its pixels, and a fingerprint).
//
//   goldens.mjs check
//       Renders every golden afresh. A render whose pixels hash as recorded passes. One that does
//       not is compared by fingerprint (the largest percentile shift per channel and the worst
//       tiles are reported), and, where the golden's PNG is in the local cache, sample by sample;
//       it passes within one 8-bit level, as approval does, and fails beyond.
//   goldens.mjs approve PROCESS_VERSION
//       Renders the set (engine/goldens/sets.mjs), writes the records and pv<N>.json, and keeps the
//       PNGs in the local cache. The rule (ADR 0002, Consequences): a process version's goldens
//       may be approved again only until that version first deploys. Process version 1 is
//       whatever first deploys, so its goldens move with the engine until then and never after;
//       from then on a change that moves any golden adds a process version instead.
//   goldens.mjs records PROCESS_VERSION --commit COMMIT --source HASH
//       Writes the records from the PNGs already in the local cache, as rendered at COMMIT (engine
//       source HASH, render.sh source): for goldens approved before records existed.
// check and approve need engine/scripts/build-linux.sh to have run. A golden's PNG is made again from
// its record with scripts/recreate-golden.mjs.
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { goldenDir, goldenManifests, requireFixtures, sha256 } from './fixtures.mjs'
import { goldenSet } from '../goldens/sets.mjs'
import { fotufilmRequest } from '../request/engine-request.mjs'
import { cameraRawVersion, writeBlobs } from './camera-raw.mjs'
import { geometryContext, lensfunCommit, needsGeometry, originalSizes, usesLensfun } from './geometry-context.mjs'
import { ONE_LEVEL, compareFingerprints, pixelRecord, readPNG } from './golden-record.mjs'

/** Each golden's request as the Linux host takes it: a crop or lens with its original's context. */
async function translated(goldens) {
  const sizes = originalSizes([...new Set(goldens.filter((g) => needsGeometry(g.request)).map((g) => g.original))])
  return Promise.all(goldens.map(async (golden) =>
    JSON.stringify(fotufilmRequest(golden.request, 'linux', needsGeometry(golden.request) ? await geometryContext(golden, sizes) : {}))))
}

const engine = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const build = join(engine, 'build', 'goldens')
const recordDir = (version) => join(engine, 'goldens', 'records', `pv${version}`)
const recordPath = (version, golden) => join(recordDir(version), `${golden.name}.json`)
const originals = Object.fromEntries(
  JSON.parse(readFileSync(join(engine, 'fixtures', 'manifest.json'), 'utf8')).originals.map((o) => [o.id, o.sha256]),
)

/** This tree's engine commit (marked when engine/ has changes not committed) and source hash. */
function renderedWith() {
  const git = (...args) => spawnSync('git', args, { cwd: engine, encoding: 'utf8' }).stdout.trim()
  const dirty = git('status', '--porcelain', '--', '.') !== ''
  const source = spawnSync(join(engine, 'scripts', 'render.sh'), ['source'], { encoding: 'utf8' }).stdout.trim()
  return { engineCommit: git('rev-parse', 'HEAD') + (dirty ? '+changes' : ''), engineSource: source }
}

/** A golden's record: its recipe (original, request, how it was rendered) and its pixels' record. */
function record(golden, version, png, rendered) {
  return {
    name: golden.name,
    processVersion: Number(version),
    original: { file: golden.original, sha256: originals[golden.original] ?? null },
    request: golden.request,
    maxEdge: golden.maxEdge,
    rendered: { ...rendered, platform: 'linux/arm64', renderer: 'engine/test/host/render.cpp, 8-bit RGB PNG' },
    ...pixelRecord(png),
  }
}

function writeRecord(version, golden, value) {
  mkdirSync(recordDir(version), { recursive: true })
  writeFileSync(recordPath(version, golden), JSON.stringify(value) + '\n')
}

const levels = (codes) => (codes / ONE_LEVEL).toFixed(2)

function fail(message) {
  console.error(message)
  process.exit(1)
}

/**
 * Renders lines of [original, out, maxEdge, request, golden or ''] for goldens, the camera
 * profile cases with their blobs (from Camera Raw's folder, in a private folder mounted read only
 * at /profiles, removed afterwards).
 */
async function render(lines, goldens, { approving = false } = {}) {
  if (!existsSync(join(engine, 'build', 'linux', 'render'))) fail('Run engine/scripts/build-linux.sh first.')
  mkdirSync(build, { recursive: true })
  const profiled = goldens.filter((golden) => golden.request.cameraProfile)
  let blobs = null
  try {
    blobs = profiled.length ? await writeBlobs(profiled) : null
  } catch (error) {
    fail(error.message)
  }
  // A profile golden is checked only against the Adobe files it was made from: Camera Raw's
  // updates change them, and then the golden is not the engine's to answer for.
  if (blobs && !approving)
    for (const golden of profiled) {
      const now = JSON.stringify(blobs.sources(golden)), then = JSON.stringify(golden.profileFiles ?? null)
      if (now !== then) {
        blobs.remove()
        fail(
          `${golden.name} was approved with ${golden.cameraRaw ?? 'unrecorded'} Camera Raw files ${then}; ` +
            `this Mac has ${cameraRawVersion() ?? 'an unknown version'} with ${now}. Approve again (goldens.mjs approve) only before ` +
            'its process version first deploys.',
        )
      }
    }
  for (const golden of profiled) golden.profileSources = blobs.sources(golden)
  const rows = lines.map((fields, i) => {
    const golden = goldens[i]
    return golden.request.cameraProfile ? [...fields, `/profiles/${blobs.file(golden)}`] : fields
  })
  writeFileSync(join(build, 'list.tsv'), rows.map((fields) => fields.join('\t')).join('\n') + '\n')
  try {
    const run = spawnSync(join(engine, 'scripts', 'docker.sh'), ['linux', '/engine/build/linux/render', '/engine/build/goldens/list.tsv'], {
      stdio: 'inherit',
      env: { ...process.env, ...(blobs ? { IMMICH_ENGINE_PROFILES: blobs.path } : {}) },
    })
    return run.status ?? 1
  } finally {
    blobs?.remove()
  }
}

/** A golden with `sameAs` must render byte for byte as that golden (every control at its default). */
function checkSameAs(goldens, dir) {
  for (const golden of goldens.filter((g) => g.sameAs)) {
    const other = goldens.find((g) => g.name === golden.sameAs)
    if (!other) fail(`${golden.name} names ${golden.sameAs}, which is not in the set.`)
    if (!readFileSync(join(dir(golden), golden.file)).equals(readFileSync(join(dir(other), other.file))))
      fail(`${golden.name} does not render byte for byte as ${golden.sameAs}.`)
    console.log(`${golden.name} renders byte for byte as ${golden.sameAs}.`)
  }
}

const [command, version] = process.argv.slice(2)
if (command === 'check') {
  requireFixtures({ goldens: false })
  const manifests = goldenManifests()
  if (!manifests.length) fail('No golden manifests in engine/goldens. Approve a process version first.')
  const lines = [], goldens = [], versions = []
  for (const manifest of manifests) {
    mkdirSync(join(build, `pv${manifest.processVersion}`), { recursive: true })
    for (const golden of manifest.goldens) {
      if (!existsSync(recordPath(manifest.processVersion, golden)))
        fail(`${golden.name} has no record (engine/goldens/records/pv${manifest.processVersion}/). Approve again, or write the records (goldens.mjs records).`)
      goldens.push(golden)
      versions.push(manifest.processVersion)
      lines.push([
        `/fixtures/originals/${golden.original}`,
        `/engine/build/goldens/pv${manifest.processVersion}/${golden.file}`,
        String(golden.maxEdge),
        null,
        '',
      ])
    }
  }
  // The Lensfun data must be what the goldens (and the parity run that passed with them) used: a
  // new pin means approving again and rerunning parity, never a silent pass.
  const commit = lensfunCommit()
  for (const golden of goldens.filter((g) => usesLensfun(g.request)))
    if (golden.lensfunCommit !== commit)
      fail(
        `${golden.name} was approved with Lensfun ${golden.lensfunCommit ?? 'unrecorded'}; this tree's data is ` +
          `${commit ?? 'missing (run engine/scripts/build-wasm.sh)'}. Approve again (goldens.mjs approve) and rerun ` +
          'test-parity.mjs, only before its process version first deploys.',
      )
  const requests = await translated(goldens)
  lines.forEach((line, i) => (line[3] = requests[i]))
  if (await render(lines, goldens)) fail('\nRendering failed.')
  let changed = 0, exact = 0
  goldens.forEach((golden, i) => {
    const version = versions[i]
    const recorded = JSON.parse(readFileSync(recordPath(version, golden), 'utf8'))
    const png = readFileSync(join(build, `pv${version}`, golden.file))
    const now = pixelRecord(png)
    if (now.width !== recorded.width || now.height !== recorded.height) {
      console.log(`CHANGED ${golden.name}: ${now.width}x${now.height}, recorded ${recorded.width}x${recorded.height}`)
      changed++
      return
    }
    if (now.pixelSha256 === recorded.pixelSha256) {
      exact++
      return
    }
    const moved = compareFingerprints(recorded.fingerprint, now.fingerprint)
    const where = moved.worstTiles.map((t) => `${t.channel} tile (${t.column}, ${t.row}) ${levels(t.shift)}`).join(', ')
    let verdict = moved.within, samples = ''
    // The PNG in the local cache, where there is one, decides sample by sample.
    const local = join(goldenDir(version), golden.file)
    if (existsSync(local)) {
      const was = readPNG(readFileSync(local)), is = readPNG(png)
      let largest = 0, over = 0
      for (let s = 0; s < was.rgb.length; s++) {
        const d = Math.abs(was.rgb[s] - is.rgb[s])
        if (d > largest) largest = d
        if (d > ONE_LEVEL) over++
      }
      verdict = largest <= ONE_LEVEL
      samples = `; the cached PNG: max ${levels(largest)} levels, ${over} samples over one`
    }
    console.log(
      `${verdict ? 'within' : 'CHANGED'} ${golden.name}: not the recorded pixels; percentiles moved by ` +
        moved.channels.map((c) => `${c.channel} ${levels(c.percentileShift)}`).join(', ') +
        ` levels; worst tiles ${where || 'none'}${samples}`,
    )
    if (!verdict) changed++
  })
  if (changed) fail(`\n${changed} golden render(s) changed. If the change is meant to alter the look, add a process version (ADR 0002).`)
  checkSameAs(goldens, () => build + '/pv1')
  console.log(`\n${lines.length} golden renders match their records (${exact} exactly).`)
} else if (command === 'approve' && /^\d+$/.test(version ?? '')) {
  requireFixtures({ goldens: false })
  const set = await goldenSet(Number(version))
  const out = join(build, `pv${version}`)
  rmSync(out, { recursive: true, force: true })
  mkdirSync(out, { recursive: true })
  const requests = await translated(set)
  const status = await render(
    set.map((golden, i) => [
      `/fixtures/originals/${golden.original}`,
      `/engine/build/goldens/pv${version}/${golden.file}`,
      String(golden.maxEdge),
      requests[i],
      '',
    ]),
    set,
    { approving: true },
  )
  if (status) fail('Rendering failed; nothing was approved.')
  checkSameAs(set, () => out)
  mkdirSync(goldenDir(version), { recursive: true })
  const rendered = renderedWith()
  rmSync(recordDir(version), { recursive: true, force: true })
  const goldens = set.map((golden) => {
    copyFileSync(join(out, golden.file), join(goldenDir(version), golden.file))
    writeRecord(version, golden, record(golden, version, readFileSync(join(out, golden.file)), rendered))
    const { profileSources, ...kept } = golden
    // A profile golden records the Adobe files it was made from (path and hash, never their data).
    const sources = profileSources ? { cameraRaw: cameraRawVersion(), profileFiles: profileSources } : {}
    // A Lensfun golden records the Lensfun commit its lens came from; check refuses another.
    if (usesLensfun(golden.request)) sources.lensfunCommit = lensfunCommit()
    return { ...kept, ...sources, sha256: sha256(join(out, golden.file)) }
  })
  const manifest = {
    comment:
      'Golden renders for this process version. The PNGs are outside git (engine/scripts/fixtures.mjs); this lists their originals, requests, sizes and hashes.',
    processVersion: Number(version),
    tolerance: { maxLevelDifference: 1 },
    goldens,
  }
  writeFileSync(join(engine, 'goldens', `pv${version}.json`), JSON.stringify(manifest, null, 2) + '\n')
  console.log(`Approved ${goldens.length} goldens for process version ${version}: records in ${recordDir(version)}, PNGs in ${goldenDir(version)}.`)
} else if (command === 'records' && /^\d+$/.test(version ?? '')) {
  const option = (flag) => (process.argv.includes(flag) ? process.argv[process.argv.indexOf(flag) + 1] : null)
  const given = option('--commit'), source = option('--source')
  if (!given || !source) fail('usage: goldens.mjs records PROCESS_VERSION --commit COMMIT --source HASH')
  // The commit as git knows it, in full: a record must name one that exists.
  const resolved = spawnSync('git', ['rev-parse', '--verify', '--quiet', `${given}^{commit}`], { cwd: engine, encoding: 'utf8' })
  if (resolved.status !== 0) fail(`${given} is not a commit in this repository.`)
  const commit = resolved.stdout.trim()
  const manifest = goldenManifests().find((m) => m.processVersion === Number(version))
  if (!manifest) fail(`No engine/goldens/pv${version}.json.`)
  for (const golden of manifest.goldens) {
    const png = join(goldenDir(version), golden.file)
    if (!existsSync(png)) fail(`${golden.name}: no PNG at ${png}.`)
    if (sha256(png) !== golden.sha256) fail(`${golden.name}: the cached PNG is not the approved one (its hash differs).`)
  }
  rmSync(recordDir(version), { recursive: true, force: true })
  for (const golden of manifest.goldens)
    writeRecord(version, golden, record(golden, version, readFileSync(join(goldenDir(version), golden.file)), { engineCommit: commit, engineSource: source }))
  console.log(`Wrote ${manifest.goldens.length} records in ${recordDir(version)}.`)
} else {
  fail('usage: goldens.mjs check | approve PROCESS_VERSION | records PROCESS_VERSION --commit COMMIT --source HASH')
}
