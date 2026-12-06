#!/usr/bin/env node
// Makes a golden's PNG again from its record (engine/goldens/records/pv<N>/NAME.json, engine/README.md
// "Golden renders"): checks out the engine commit it records in a temporary worktree, builds the
// Linux host there (scripts/build-linux.sh, in Docker), renders the golden with that commit's own
// request translator and render driver, and says whether the pixels hash as recorded.
//
//   recreate-golden.mjs NAME [--version N] [--out FILE] [--keep]
//
// Needs Docker and the fixtures' originals; a camera profile golden also needs Camera Raw's folder.
// --keep leaves the worktree (and its build) for another golden of the same commit.
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { pixelRecord } from './golden-record.mjs'

const engine = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const option = (flag, fallback = null) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : fallback)
const name = args[0]
const version = option('--version', '1')
function fail(message) {
  console.error(message)
  process.exit(1)
}
if (!name || name.startsWith('--')) fail('usage: recreate-golden.mjs NAME [--version N] [--out FILE] [--keep]')
const recordFile = join(engine, 'goldens', 'records', `pv${version}`, `${name}.json`)
if (!existsSync(recordFile)) fail(`No record ${recordFile}.`)
const recorded = JSON.parse(readFileSync(recordFile, 'utf8'))
const [commit, changes] = recorded.rendered.engineCommit.split('+')
if (changes) console.warn(`The record says ${commit} had changes not committed: the render may not reproduce.`)

const run = (command, commandArgs, options = {}) => {
  const result = spawnSync(command, commandArgs, { stdio: 'inherit', ...options })
  if (result.status !== 0) fail(`${command} ${commandArgs.join(' ')} failed.`)
  return result
}
const tree = join(tmpdir(), `immich-golden-${commit.slice(0, 12)}`)
if (!existsSync(tree)) run('git', ['worktree', 'add', '--detach', tree, commit], { cwd: engine })
const there = join(tree, 'engine')
try {
  const source = spawnSync(join(there, 'scripts', 'render.sh'), ['source'], { encoding: 'utf8' }).stdout.trim()
  if (source !== recorded.rendered.engineSource)
    console.warn(`The checkout's engine source is ${source}; the record says ${recorded.rendered.engineSource}.`)
  run(join(there, 'scripts', 'build-linux.sh'), [])
  // That commit's own translation of the request, as its goldens.mjs made it.
  const { fotufilmRequest } = await import(pathToFileURL(join(there, 'request', 'engine-request.mjs')))
  const geometry = await import(pathToFileURL(join(there, 'scripts', 'geometry-context.mjs')))
  const golden = { name, original: recorded.original.file, request: recorded.request, maxEdge: recorded.maxEdge }
  const context = geometry.needsGeometry(golden.request)
    ? await geometry.geometryContext(golden, geometry.originalSizes([golden.original]))
    : {}
  const file = `${name}.png`
  const fields = [`/fixtures/originals/${golden.original}`, `/engine/build/goldens/recreated/${file}`, String(golden.maxEdge),
    JSON.stringify(fotufilmRequest(golden.request, 'linux', context)), '']
  let blobs = null, env = process.env
  if (golden.request.cameraProfile) {
    const { writeBlobs } = await import(pathToFileURL(join(there, 'scripts', 'camera-raw.mjs')))
    blobs = await writeBlobs([golden])
    fields.push(`/profiles/${blobs.file(golden)}`)
    env = { ...env, IMMICH_ENGINE_PROFILES: blobs.path }
  }
  mkdirSync(join(there, 'build', 'goldens', 'recreated'), { recursive: true })
  writeFileSync(join(there, 'build', 'goldens', 'recreated', 'list.tsv'), fields.join('\t') + '\n')
  try {
    run(join(there, 'scripts', 'docker.sh'), ['linux', '/engine/build/linux/render', '/engine/build/goldens/recreated/list.tsv'], { env })
  } finally {
    blobs?.remove()
  }
  const made = join(there, 'build', 'goldens', 'recreated', file)
  const out = resolve(option('--out', join(engine, 'build', 'goldens', 'recreated', file)))
  mkdirSync(dirname(out), { recursive: true })
  copyFileSync(made, out)
  const now = pixelRecord(readFileSync(out))
  const same = now.pixelSha256 === recorded.pixelSha256
  console.log(`${same ? 'Recreated' : 'NOT the recorded pixels:'} ${name} at ${out} (${now.width}x${now.height}, pixels ${now.pixelSha256.slice(0, 16)}…).`)
  if (!same) process.exitCode = 1
} finally {
  if (!args.includes('--keep')) spawnSync('git', ['worktree', 'remove', '--force', tree], { cwd: engine, stdio: 'inherit' })
}
