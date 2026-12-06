#!/usr/bin/env node
// Copies, out of a Camera Raw folder, only the camera and lens profiles a library needs into a
// profiles folder for immich-render (engine/render/README.md, the /profiles mount): each camera's
// Adobe Standard DCP, the Adobe Color look, and the lens profiles (.lcp) of its lenses, a few
// dozen files rather than Adobe's thousands. Files keep their path under the Camera Raw folder.
// It reads the source only, writes only the destination, and refuses a destination inside any git
// work tree (this repository's, another worktree's, any other): Adobe's files are never committed.
// The repository also ignores *.dcp and *.lcp as a second line of defence.
//
//   node engine/scripts/select-profiles.mjs --from CAMERA_RAW --to PROFILES
//        (--cameras FILE | --camera NAME)... [--sidecars FOLDER]...
//
// FILE holds one camera a line, as Immich's EXIF table records it: make, model and (optionally)
// lens model separated by tabs; this query on Immich's database writes it (psql):
//
//   \copy (SELECT DISTINCT e.make, e.model, coalesce(e."lensModel", '') FROM asset_exif e
//          JOIN asset a ON a.id = e."assetId"
//          WHERE a."deletedAt" IS NULL AND e.make IS NOT NULL AND e.model IS NOT NULL
//          ORDER BY 1, 2, 3) TO 'cameras.tsv'
//
// A lens profile is copied when its lens is one of the file's lens models (sameLens: the names as
// words), or when a Lightroom sidecar (an .xmp under a --sidecars FOLDER) names it by
// crs:LensProfileDigest (its MD5) or crs:LensProfileFilename. Only files that read as lens
// profiles are copied.
//
// A DCP is chosen by what it says (its UniqueCameraModel and ProfileName tags), as immich-render
// matches it. EXIF names a camera as its maker writes it ("NIKON CORPORATION", "NIKON D3200"),
// Adobe as its DNG Converter does ("Nikon D3200"); a DCP is taken when its camera name holds the
// EXIF model (less any maker word) as whole words and names the same maker. That errs towards
// copying more, never less, except where Adobe names a camera otherwise (Canon's Rebel names): the
// script lists every camera it found nothing for, and `--camera "Canon EOS 1100D"` adds a camera
// by Adobe's name. The selection is listed in PROFILES/selection.json.
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { lstat, open, readdir, readFile } from 'node:fs/promises'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ADOBE_COLOR, ADOBE_STANDARD, LIMITS, ProfileFileError, dcpIdentity, parseLookXMP } from '../render/camera-profiles.mjs'
import { LENS_FILE_LIMITS, lcpDigest, lcpIdentity, sameLens } from '../render/lens-profiles.mjs'

/** The git work tree a path lies in (a folder holding `.git`, a folder or a worktree's file), or null. */
export function workTreeOf(path) {
  let existing = resolve(path)
  while (!existsSync(existing)) existing = dirname(existing)
  for (let folder = realpathSync(existing); ; folder = dirname(folder)) {
    if (existsSync(join(folder, '.git'))) return folder
    if (dirname(folder) === folder) return null
  }
}

// Makers as EXIF writes them, to the word Adobe's camera names start with.
const MAKERS = new Map(
  Object.entries({
    'nikon corporation': 'nikon',
    'canon': 'canon',
    'panasonic': 'panasonic',
    'olympus imaging corp.': 'olympus',
    'olympus corporation': 'olympus',
    'om digital solutions': 'om',
    'sony': 'sony',
    'fujifilm': 'fujifilm',
    'google': 'google',
    'dji': 'dji',
    'ricoh imaging company, ltd.': 'ricoh',
    'pentax corporation': 'pentax',
    'leica camera ag': 'leica',
    'samsung': 'samsung',
    'apple': 'apple',
    'hasselblad': 'hasselblad',
  }),
)

const words = (text) => ` ${text.toLowerCase().replace(/[\s_()\-]+/g, ' ').trim()} `

/** Whether a DCP's camera name is the EXIF camera (make, model), erring towards yes. */
export function sameCamera(adobeName, make, model) {
  const maker = MAKERS.get(make.trim().toLowerCase()) ?? make.trim().toLowerCase().split(/\s+/)[0]
  let tail = words(model)
  for (const word of new Set([maker, ...make.toLowerCase().split(/\s+/)])) if (word) tail = tail.replace(` ${word} `, ' ')
  tail = tail.trim()
  if (!tail) return false
  const name = words(adobeName)
  return name.includes(` ${tail} `) && name.includes(` ${maker} `)
}

/** Every file under a folder, its path and size; links not followed. */
async function files(root) {
  const out = []
  async function visit(dir, depth) {
    if (depth > LIMITS.folderDepth || out.length > LIMITS.folderEntries) return
    for (const name of (await readdir(dir)).sort()) {
      const path = join(dir, name)
      const stat = await lstat(path)
      if (stat.isDirectory()) await visit(path, depth + 1)
      else if (stat.isFile()) out.push({ path, size: stat.size })
    }
  }
  await visit(root, 0)
  return out
}

async function identity(path, size) {
  if (size > LIMITS.dcpBytes) return null
  const handle = await open(path, 'r')
  try {
    const bytes = Buffer.alloc(size)
    await handle.read(bytes, 0, size, 0)
    return dcpIdentity(bytes)
  } catch (error) {
    if (error instanceof ProfileFileError) return null
    throw error
  } finally {
    await handle.close()
  }
}

const SIDECAR_FIELD = (name) => new RegExp(`crs:${name}="([^"]*)"|<crs:${name}>([^<]*)</crs:${name}>`)

/** The lens profiles Lightroom sidecars (.xmp files under `folder`) name: [{ file, digest }], each once. */
export async function sidecarLensProfiles(folder) {
  const found = new Map()
  for (const { path, size } of await files(folder)) {
    if (!/\.xmp$/i.test(path) || size > LIMITS.xmpBytes) continue
    const text = await readFile(path, 'utf8')
    const [file, digest] = ['LensProfileFilename', 'LensProfileDigest'].map((name) => {
      const m = text.match(SIDECAR_FIELD(name))
      return (m?.[1] ?? m?.[2] ?? '').trim() || null
    })
    if (file || digest) found.set(`${file}\t${digest}`, { file, digest: digest?.toUpperCase() ?? null })
  }
  return [...found.values()]
}

/**
 * The selection: which files of `from` the cameras need. `cameras` are [make, model] or
 * [make, model, lens model] from EXIF; `adobeNames` cameras by Adobe's name; `lensProfiles`
 * [{ file, digest }] from sidecars (sidecarLensProfiles). Returns { files: [relative paths],
 * unmatched, unmatchedLenses, unmatchedLensProfiles }.
 */
export async function selectProfiles(from, { cameras = [], adobeNames = [], lensProfiles = [] }) {
  const chosen = new Set()
  const matched = new Set()
  const lenses = [...new Set(cameras.map((camera) => camera[2]).filter(Boolean))]
  const lensesFound = new Set(), referencesFound = new Set()
  for (const { path, size } of await files(from)) {
    if (/\.lcp$/i.test(path)) {
      if (size > LENS_FILE_LIMITS.lcpBytes) continue
      const bytes = await readFile(path)
      const found = lcpIdentity(bytes.toString('utf8'))
      if (!found) continue
      const digest = lcpDigest(bytes), file = basename(path)
      const references = lensProfiles.filter((ref) => (ref.digest && ref.digest.toUpperCase() === digest) || ref.file === file)
      const named = lenses.filter((lens) => sameLens(lens, found.lensNames))
      if (!references.length && !named.length) continue
      chosen.add(relative(from, path))
      references.forEach((ref) => referencesFound.add(ref))
      named.forEach((lens) => lensesFound.add(lens))
    } else if (/\.dcp$/i.test(path)) {
      const found = await identity(path, size)
      if (found?.profileName !== ADOBE_STANDARD) continue
      const pairs = cameras.filter(([make, model]) => sameCamera(found.cameraModel, make, model))
      const named = adobeNames.includes(found.cameraModel)
      if (!pairs.length && !named) continue
      chosen.add(relative(from, path))
      pairs.forEach((pair) => matched.add(cameraKey(pair)))
      if (named) matched.add(found.cameraModel)
    } else if (/\.xmp$/i.test(path) && size <= LIMITS.xmpBytes) {
      try {
        const look = parseLookXMP(await readFile(path, 'latin1'))
        if (look.name === ADOBE_COLOR && look.cameraProfile === ADOBE_STANDARD) chosen.add(relative(from, path))
      } catch (error) {
        if (!(error instanceof ProfileFileError)) throw error
      }
    }
  }
  const unmatched = [...new Set([...cameras.map(cameraKey), ...adobeNames])].filter((camera) => !matched.has(camera))
  return {
    files: [...chosen].sort(),
    unmatched,
    unmatchedLenses: lenses.filter((lens) => !lensesFound.has(lens)),
    unmatchedLensProfiles: lensProfiles.filter((ref) => !referencesFound.has(ref)),
  }
}

const cameraKey = ([make, model]) => `${make}\t${model}`

/** Copies the selection into `to`, which must lie outside this repository. */
export async function writeSelection(from, to, cameras) {
  // Checked through the nearest folder that exists, before anything is made.
  const tree = workTreeOf(to)
  if (tree) throw new Error(`${to} is inside the git work tree ${tree}; Adobe's files never go there.`)
  mkdirSync(resolve(to), { recursive: true })
  const real = realpathSync(resolve(to))
  const selection = await selectProfiles(from, cameras)
  const listed = []
  for (const file of selection.files) {
    const target = join(real, file)
    mkdirSync(dirname(target), { recursive: true })
    copyFileSync(join(from, file), target)
    listed.push({ file, sha256: createHash('sha256').update(readFileSync(target)).digest('hex') })
  }
  writeFileSync(
    join(real, 'selection.json'),
    JSON.stringify(
      {
        from,
        cameras: cameras.cameras ?? [],
        adobeNames: cameras.adobeNames ?? [],
        lensProfiles: cameras.lensProfiles ?? [],
        files: listed,
        unmatched: selection.unmatched,
        unmatchedLenses: selection.unmatchedLenses,
        unmatchedLensProfiles: selection.unmatchedLensProfiles,
      },
      null,
      2,
    ) + '\n',
  )
  return selection
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const values = (flag) => args.flatMap((arg, i) => (arg === flag ? [args[i + 1]] : []))
  const [from] = values('--from'), [to] = values('--to')
  const cameras = values('--cameras').flatMap((file) =>
    readFileSync(file, 'utf8')
      .split('\n')
      .map((line) => line.split('\t'))
      .filter((fields) => (fields.length === 2 || fields.length === 3) && fields[0].trim() && fields[1].trim())
      .map((fields) => fields.map((field) => field.trim())),
  )
  const adobeNames = values('--camera')
  if (!from || !to || (!cameras.length && !adobeNames.length)) {
    console.error('usage: select-profiles.mjs --from CAMERA_RAW --to PROFILES (--cameras FILE | --camera NAME)... [--sidecars FOLDER]...')
    process.exit(2)
  }
  try {
    const lensProfiles = (await Promise.all(values('--sidecars').map(sidecarLensProfiles))).flat()
    const selection = await writeSelection(from, to, { cameras, adobeNames, lensProfiles })
    console.log(`Copied ${selection.files.length} files into ${to}.`)
    if (selection.unmatched.length) console.log(`No Adobe Standard profile found for:\n  ${selection.unmatched.join('\n  ')}`)
    if (selection.unmatchedLenses.length) console.log(`No lens profile found for:\n  ${selection.unmatchedLenses.join('\n  ')}`)
    if (selection.unmatchedLensProfiles.length)
      console.log(`Sidecars name lens profiles not found:\n  ${selection.unmatchedLensProfiles.map((ref) => ref.file ?? ref.digest).join('\n  ')}`)
  } catch (error) {
    console.error(error.message)
    process.exit(1)
  }
}
