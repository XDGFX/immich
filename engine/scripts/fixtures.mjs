#!/usr/bin/env node
// The test originals and the golden renders made from them live outside git, in the fixtures
// directory ($IMMICH_ENGINE_FIXTURES, default ~/.cache/immich-engine-fixtures). Only their
// manifests are committed: engine/fixtures/manifest.json and engine/goldens/pv*.json.
//
//   fixtures.mjs fetch [--photos SHARE] [--originals STORE] [--goldens STORE]
//       --photos copies each original from the photos share (read only), checks it against the
//       manifest's source hash, scrubs the copy (exiftool, as the manifest's `scrub` says) and
//       checks the result against the manifest's hash. --originals copies the scrubbed originals
//       from STORE/originals/ instead, and --goldens each golden from STORE/goldens/.
//   fixtures.mjs store-originals STORE
//   fixtures.mjs store-goldens STORE
//       Copies the fixtures directory's scrubbed originals, or its goldens, to STORE, after
//       checking their hashes. STORE is any directory or mounted path.
//   fixtures.mjs check [--originals-only]
//       Fails, naming the command that fixes it, if any file is missing or has changed.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const engine = resolve(dirname(fileURLToPath(import.meta.url)), '..')
export const fixturesDir = () =>
  resolve(process.env.IMMICH_ENGINE_FIXTURES || join(homedir(), '.cache', 'immich-engine-fixtures'))
export const originalsManifest = () => JSON.parse(readFileSync(join(engine, 'fixtures', 'manifest.json'), 'utf8'))

const manifestsMatching = (pattern) =>
  readdirSync(join(engine, 'goldens'))
    .filter((name) => pattern.test(name))
    .map((name) => ({ name, dir: name.replace(/\.json$/, ''), ...JSON.parse(readFileSync(join(engine, 'goldens', name), 'utf8')) }))
/** The Linux host's goldens (engine/scripts/goldens.mjs), one manifest per process version. */
export const goldenManifests = () => manifestsMatching(/^pv\d+\.json$/)
/** Every golden kept outside git: the host's, and immich-render's 16-bit ones (pvN-render.json). */
export const storedGoldenManifests = () => manifestsMatching(/^pv\d+(-render)?\.json$/)

export const sha256 = (path) => createHash('sha256').update(readFileSync(path)).digest('hex')
const sha256Of = (bytes) => createHash('sha256').update(bytes).digest('hex')
export const goldenDir = (processVersion) => join(fixturesDir(), 'goldens', `pv${processVersion}`)
const storedDir = (manifest) => join(fixturesDir(), 'goldens', manifest.dir)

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

/**
 * Overwrites the one occurrence of `value` in `bytes` with ASCII zeros, for a tag exiftool cannot
 * write (DJI's SensorID). Throws unless it occurs exactly once.
 */
export function zeroValue(bytes, value, tag = 'value') {
  if (!value.length) throw new Error(`${tag} is empty.`)
  const found = []
  for (let at = bytes.indexOf(value); at >= 0; at = bytes.indexOf(value, at + 1)) found.push(at)
  if (found.length !== 1) throw new Error(`${tag} occurs ${found.length} times, not once.`)
  bytes.fill(0x30, found[0], found[0] + value.length)
  return bytes
}

/** Scrubs `from` into `to` as the manifest's entry says: exiftool's arguments, then the zeroed tags. */
/**
 * Scrubs `from` into `to` as `scrub` says: exiftool's arguments, then the tags zeroed in place.
 * On any failure `to` is removed, as a part-scrubbed copy may still hold a serial.
 */
export function scrubFile(scrub, from, to, label = to) {
  rmSync(to, { force: true })
  try {
    execFileSync('exiftool', ['-q', ...scrub.exiftool, '-o', to, from], { stdio: ['ignore', 'ignore', 'pipe'] })
    for (const tag of scrub.zero ?? []) {
      const value = execFileSync('exiftool', ['-b', `-${tag}`, to])
      writeFileSync(to, zeroValue(readFileSync(to), value, `${label}: ${tag}`))
    }
  } catch (error) {
    rmSync(to, { force: true })
    throw error
  }
}

/** Personal tags, by name: what a scrubbed fixture must hold no value in. */
const PERSONAL = /serial|owner|artist|copyright|comment|keyword|caption|creator|by-?line|author|^subject$/i
const COORDINATE = /latitude|longitude|gpsposition|altitude/i
// Groups whose tags of these names describe something else: the colour profile's maker and
// copyright, and exiftool's own and the filesystem's fields.
const NOT_PERSONAL = /^(ICC-header|ICC_Profile|ICC-meas|ExifTool|System):/
// A serial written as zeros, a blank, or a format code, holds no value.
const empty = (value) => (typeof value === 'number' ? value === 0 : /^[0\s\0]*$/.test(String(value)))

/**
 * The tags of a file that still hold location or personal values, by group and name (never their
 * values): any coordinate other than zero, and any serial, owner, artist, copyright, comment,
 * keyword, caption or creator with a value.
 */
export function personalTags(path) {
  const [tags] = JSON.parse(execFileSync('exiftool', ['-j', '-a', '-G1', '-n', '-s', path], { encoding: 'utf8', maxBuffer: 64 << 20 }))
  return Object.entries(tags)
    .filter(([key, value]) => {
      if (NOT_PERSONAL.test(key) || key === 'SourceFile') return false
      const name = key.split(':').pop()
      if (COORDINATE.test(name)) return (String(value).match(/-?\d+(\.\d+)?/g) ?? []).some((n) => Number(n) !== 0)
      return PERSONAL.test(name) && !/Format$/.test(name) && !empty(value)
    })
    .map(([key]) => key)
}

function exiftoolVersion() {
  try {
    return execFileSync('exiftool', ['-ver'], { encoding: 'utf8' }).trim()
  } catch {
    fail('fetch --photos needs exiftool on the PATH, to scrub the originals. Or fetch them scrubbed: fixtures.mjs fetch --originals <store>.')
  }
}

function fetchFromPhotos(photos) {
  const manifest = originalsManifest()
  const version = exiftoolVersion()
  for (const original of manifest.originals) {
    const to = join(fixturesDir(), 'originals', original.id)
    if (existsSync(to) && sha256(to) === original.sha256) {
      console.log(`kept ${original.id}`)
      continue
    }
    const from = join(photos, original.path)
    if (!existsSync(from)) fail(`Not found: ${from}`)
    if (sha256(from) !== original.source.sha256)
      fail(`${from} is not the file the manifest names (its SHA-256 differs from source.sha256): the library copy has changed.`)
    mkdirSync(dirname(to), { recursive: true })
    const scrubbed = `${to}.scrubbing`
    try {
      scrubFile(original.scrub, from, scrubbed, original.id)
    } catch (error) {
      fail(`${original.id} could not be scrubbed: ${error.message.split('\n')[0]}`)
    }
    // The scrub's post-condition, whatever exiftool did: no location, no personal field.
    const left = personalTags(scrubbed)
    if (left.length) {
      rmSync(scrubbed, { force: true })
      fail(`${original.id} still holds ${left.join(', ')} after its scrub. Add them to its scrub in engine/fixtures/manifest.json.`)
    }
    const got = sha256Of(readFileSync(scrubbed))
    if (got !== original.sha256) {
      rmSync(scrubbed, { force: true })
      const cause =
        version === manifest.exiftool
          ? `exiftool is ${version}, as when the manifest was made, so the scrub itself differs (an exiftool config file, or the manifest's arguments)`
          : `exiftool ${version} scrubs differently from ${manifest.exiftool}, which made the manifest`
      fail(
        `${original.id} scrubs to SHA-256 ${got}, the manifest says ${original.sha256}. The library file is the right one: ${cause}. ` +
          `Fetch the scrubbed originals from the store instead: node engine/scripts/fixtures.mjs fetch --originals <store>.`,
      )
    }
    renameSync(scrubbed, to)
    console.log(`scrubbed ${original.id}`)
  }
}

/** Problems with the fixtures directory, each a line naming the file. */
export function problems({ goldens = true } = {}) {
  const found = []
  for (const original of originalsManifest().originals) {
    const path = join(fixturesDir(), 'originals', original.id)
    if (!existsSync(path)) found.push(`missing original ${path}`)
    else if (sha256(path) !== original.sha256) found.push(`changed original ${path}`)
  }
  if (goldens)
    for (const manifest of storedGoldenManifests())
      for (const golden of manifest.goldens) {
        const path = join(storedDir(manifest), golden.file)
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
    const originals = option(args, '--originals')
    const store = option(args, '--goldens')
    if (!photos && !originals && !store) fail(`usage: ${FETCH}`)
    if (photos) fetchFromPhotos(photos)
    if (originals)
      for (const original of originalsManifest().originals) {
        const done = copyChecked(join(originals, 'originals', original.id), join(fixturesDir(), 'originals', original.id), original.sha256)
        console.log(`${done} ${original.id}`)
      }
    if (store)
      for (const manifest of storedGoldenManifests())
        for (const golden of manifest.goldens) {
          const done = copyChecked(join(store, 'goldens', manifest.dir, golden.file), join(storedDir(manifest), golden.file), golden.sha256)
          console.log(`${done} ${manifest.dir}/${golden.file}`)
        }
  } else if (command === 'store-originals' || command === 'store-goldens') {
    const store = args[0]
    if (!store) fail(`usage: node engine/scripts/fixtures.mjs ${command} STORE`)
    if (command === 'store-originals')
      for (const original of originalsManifest().originals) {
        copyChecked(join(fixturesDir(), 'originals', original.id), join(store, 'originals', original.id), original.sha256)
        console.log(`stored ${original.id}`)
      }
    else
      for (const manifest of storedGoldenManifests())
        for (const golden of manifest.goldens) {
          copyChecked(join(storedDir(manifest), golden.file), join(store, 'goldens', manifest.dir, golden.file), golden.sha256)
          console.log(`stored ${manifest.dir}/${golden.file}`)
        }
  } else if (command === 'check') {
    requireFixtures({ goldens: !args.includes('--originals-only') })
    console.log(`Fixtures in ${fixturesDir()} match their manifests.`)
  } else {
    fail('usage: fixtures.mjs fetch|store-originals|store-goldens|check (see the header of this file)')
  }
}
