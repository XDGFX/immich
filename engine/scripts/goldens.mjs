#!/usr/bin/env node
// Golden renders per process version (ADR 0002), rendered by the Linux host library. The goldens
// live outside git in the fixtures directory; engine/goldens/pv<N>.json holds, per golden, the
// original, the engine request, the size and the PNG's SHA-256.
//
//   goldens.mjs check
//       Renders every golden afresh and fails if one differs from its file by more than one
//       8-bit level, or if a golden file no longer matches its hash.
//   goldens.mjs approve PROCESS_VERSION
//       Renders the set (engine/goldens/sets.mjs) and writes the PNGs to the fixtures directory
//       and their hashes to engine/goldens/pv<N>.json. Then keep them with
//       `fixtures.mjs store-goldens STORE`. The rule (ADR 0002, Consequences): a process version's goldens
//       may be approved again only until that version first deploys. Process version 1 is
//       whatever first deploys, so its goldens move with the engine until then and never after;
//       from then on a change that moves any golden adds a process version instead.
// Both need engine/scripts/build-linux.sh to have run.
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { goldenDir, goldenManifests, requireFixtures, sha256 } from './fixtures.mjs'
import { goldenSet } from '../goldens/sets.mjs'
import { fotufilmRequest } from '../request/engine-request.mjs'
import { cameraRawVersion, writeBlobs } from './camera-raw.mjs'
import { geometryContext, lensfunCommit, needsGeometry, originalSizes, usesLensfun } from './geometry-context.mjs'

/** Each golden's request as the Linux host takes it: a crop or lens with its original's context. */
async function translated(goldens) {
  const sizes = originalSizes([...new Set(goldens.filter((g) => needsGeometry(g.request)).map((g) => g.original))])
  return Promise.all(goldens.map(async (golden) =>
    JSON.stringify(fotufilmRequest(golden.request, 'linux', needsGeometry(golden.request) ? await geometryContext(golden, sizes) : {}))))
}

const engine = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const build = join(engine, 'build', 'goldens')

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
  requireFixtures()
  const manifests = goldenManifests()
  if (!manifests.length) fail('No golden manifests in engine/goldens. Approve a process version first.')
  const lines = [], goldens = []
  for (const manifest of manifests) {
    mkdirSync(join(build, `pv${manifest.processVersion}`), { recursive: true })
    for (const golden of manifest.goldens) {
      goldens.push(golden)
      lines.push([
        `/fixtures/originals/${golden.original}`,
        `/engine/build/goldens/pv${manifest.processVersion}/${golden.file}`,
        String(golden.maxEdge),
        null,
        `/fixtures/goldens/pv${manifest.processVersion}/${golden.file}`,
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
  const status = await render(lines, goldens)
  if (status) fail('\nA golden render changed. If the change is meant to alter the look, add a process version (ADR 0002).')
  checkSameAs(goldens, () => build + '/pv1')
  console.log(`\n${lines.length} golden renders match.`)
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
  const goldens = set.map((golden) => {
    copyFileSync(join(out, golden.file), join(goldenDir(version), golden.file))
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
  console.log(`Approved ${goldens.length} goldens for process version ${version} in ${goldenDir(version)}.`)
  console.log('Keep them: node engine/scripts/fixtures.mjs store-goldens <golden store>')
} else {
  fail('usage: goldens.mjs check | approve PROCESS_VERSION')
}
