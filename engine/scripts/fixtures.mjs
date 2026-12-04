#!/usr/bin/env node
// Cal's originals and the golden renders made from them live outside git, in the fixtures
// directory ($IMMICH_ENGINE_FIXTURES, default ~/.cache/immich-engine-fixtures). Only their
// manifests are committed: engine/fixtures/manifest.json and engine/goldens/pv*.json.
//
//   fixtures.mjs fetch --photos SHARE [--goldens STORE]
//       Copies each original from the photos share (read only) and, given a store, each golden
//       from STORE/goldens/, checking every file against its manifest's SHA-256.
//   fixtures.mjs store-goldens STORE
//       Copies the fixtures directory's goldens to STORE/goldens/, after checking their hashes.
//   fixtures.mjs check [--originals-only]
//       Fails, naming the command that fixes it, if any file is missing or has changed.
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const engine = resolve(dirname(fileURLToPath(import.meta.url)), '..')
export const fixturesDir = () =>
  resolve(process.env.IMMICH_ENGINE_FIXTURES || join(homedir(), '.cache', 'immich-engine-fixtures'))
export const originalsManifest = () => JSON.parse(readFileSync(join(engine, 'fixtures', 'manifest.json'), 'utf8'))
export const goldenManifests = () =>
  readdirSync(join(engine, 'goldens'))
    .filter((name) => /^pv\d+\.json$/.test(name))
    .map((name) => ({ name, ...JSON.parse(readFileSync(join(engine, 'goldens', name), 'utf8')) }))

export const sha256 = (path) => createHash('sha256').update(readFileSync(path)).digest('hex')
export const goldenDir = (processVersion) => join(fixturesDir(), 'goldens', `pv${processVersion}`)

const FETCH = 'node engine/scripts/fixtures.mjs fetch --photos <photos share> --goldens <golden store>'

function fail(message) {
  console.error(message)
  process.exit(1)
}

function copyChecked(from, to, want) {
  if (!existsSync(from)) fail(`Not found: ${from}`)
  mkdirSync(dirname(to), { recursive: true })
  if (existsSync(to) && sha256(to) === want) return 'kept'
  copyFileSync(from, to)
  const got = sha256(to)
  if (got !== want) fail(`${from} has SHA-256 ${got}, the manifest says ${want}.`)
  return 'copied'
}

/// Problems with the fixtures directory, each a line naming the file.
export function problems({ goldens = true } = {}) {
  const found = []
  for (const original of originalsManifest().originals) {
    const path = join(fixturesDir(), 'originals', original.id)
    if (!existsSync(path)) found.push(`missing original ${path}`)
    else if (sha256(path) !== original.sha256) found.push(`changed original ${path}`)
  }
  if (goldens)
    for (const manifest of goldenManifests())
      for (const golden of manifest.goldens) {
        const path = join(goldenDir(manifest.processVersion), golden.file)
        if (!existsSync(path)) found.push(`missing golden ${path}`)
        else if (sha256(path) !== golden.sha256)
          found.push(`golden ${path} does not match its hash in engine/goldens/${manifest.name}`)
      }
  return found
}

export function requireFixtures(options) {
  const found = problems(options)
  if (found.length)
    fail(`${found.join('\n')}\n\nThe engine fixtures are outside git. Fetch them with:\n  ${FETCH}`)
}

function option(args, name) {
  const at = args.indexOf(name)
  return at >= 0 ? args[at + 1] : undefined
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [command, ...args] = process.argv.slice(2)
  if (command === 'fetch') {
    const photos = option(args, '--photos')
    const store = option(args, '--goldens')
    if (!photos && !store) fail(`usage: ${FETCH}`)
    if (photos)
      for (const original of originalsManifest().originals) {
        const done = copyChecked(join(photos, original.path), join(fixturesDir(), 'originals', original.id), original.sha256)
        console.log(`${done} ${original.id}`)
      }
    if (store)
      for (const manifest of goldenManifests())
        for (const golden of manifest.goldens) {
          const from = join(store, 'goldens', `pv${manifest.processVersion}`, golden.file)
          const done = copyChecked(from, join(goldenDir(manifest.processVersion), golden.file), golden.sha256)
          console.log(`${done} pv${manifest.processVersion}/${golden.file}`)
        }
  } else if (command === 'store-goldens') {
    const store = args[0]
    if (!store) fail('usage: node engine/scripts/fixtures.mjs store-goldens STORE')
    for (const manifest of goldenManifests())
      for (const golden of manifest.goldens) {
        const from = join(goldenDir(manifest.processVersion), golden.file)
        copyChecked(from, join(store, 'goldens', `pv${manifest.processVersion}`, golden.file), golden.sha256)
        console.log(`stored pv${manifest.processVersion}/${golden.file}`)
      }
  } else if (command === 'check') {
    requireFixtures({ goldens: !args.includes('--originals-only') })
    console.log(`Fixtures in ${fixturesDir()} match their manifests.`)
  } else {
    fail('usage: fixtures.mjs fetch|store-goldens|check (see the header of this file)')
  }
}
