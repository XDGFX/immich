// Adobe's Camera Raw folder, for the golden and parity cases that render Adobe Standard and Adobe
// Color: this Mac's own (IMMICH_CAMERA_RAW to use another), read only. Those cases fail, naming
// the folder, when it is missing; they never skip. What they derive from Adobe's files (a
// selection, blobs) goes to a temporary folder outside the repository and the fixtures store, and
// is removed afterwards.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { createProfileStore } from '../render/camera-profiles.mjs'
import { writeSelection } from './select-profiles.mjs'

export const CAMERA_RAW = process.env.IMMICH_CAMERA_RAW || '/Library/Application Support/Adobe/CameraRaw'

/**
 * Camera Raw's version on this Mac (its Photoshop plug-in, else Lightroom Classic's), or null. The
 * profile goldens record it beside the hashes of the files they were made from.
 */
export function cameraRawVersion() {
  const plists = [
    ['Camera Raw', '/Library/Application Support/Adobe/Plug-Ins/CC/File Formats/Camera Raw.plugin/Contents/Info.plist'],
    ['Lightroom Classic', '/Applications/Adobe Lightroom Classic/Adobe Lightroom Classic.app/Contents/Info.plist'],
  ]
  for (const [name, plist] of plists) {
    if (!existsSync(plist)) continue
    const read = spawnSync('/usr/libexec/PlistBuddy', ['-c', 'Print CFBundleShortVersionString', plist], { encoding: 'utf8' })
    if (read.status === 0) return `${name} ${read.stdout.trim()}`
  }
  return null
}

/** Throws, naming the folder, unless Camera Raw's profiles are there. */
export function requireCameraRaw(what) {
  if (!existsSync(join(CAMERA_RAW, 'CameraProfiles')))
    throw new Error(`${what} need Adobe's Camera Raw folder at ${CAMERA_RAW} (or IMMICH_CAMERA_RAW): it is missing.`)
}

/** A temporary folder outside the repository, removed by `remove()`. */
export function privateFolder(label) {
  const path = mkdtempSync(join(tmpdir(), `immich-${label}-`))
  return { path, remove: () => rmSync(path, { recursive: true, force: true }) }
}

/**
 * The blobs for cases ({ cameraModel, request: { cameraProfile } }), written to a private folder:
 * resolves { path, remove, file(case) } with each case's blob file name. Throws for a case whose
 * camera has no such profile in Camera Raw.
 */
export async function writeBlobs(cases) {
  requireCameraRaw('The camera profile cases')
  const store = createProfileStore(CAMERA_RAW)
  const folder = privateFolder('profile-blobs')
  const name = (c) => `${c.cameraModel}--${c.request.cameraProfile}.blob`.replace(/[^A-Za-z0-9.-]+/g, '-')
  const sources = new Map()
  for (const c of cases) {
    const blob = await store.blob(c.cameraModel, c.request.cameraProfile)
    if (!blob) {
      folder.remove()
      throw new Error(`Camera Raw at ${CAMERA_RAW} has no ${c.request.cameraProfile} for ${c.cameraModel}.`)
    }
    writeFileSync(join(folder.path, name(c)), blob)
    const files = await store.files(c.cameraModel, c.request.cameraProfile)
    sources.set(c, files.map((path) => ({ file: relative(CAMERA_RAW, path), sha256: createHash('sha256').update(readFileSync(path)).digest('hex') })))
  }
  /** `sources(case)`: the Adobe files its blob was made from, relative to Camera Raw, with their hashes. */
  return { ...folder, file: name, sources: (c) => sources.get(c) }
}

/**
 * A profiles folder made by select-profiles.mjs for these cameras (Adobe's names) and lens profiles
 * ({ file, digest }), checked to give every camera profile and blob the whole Camera Raw folder gives
 * and to hold every lens profile asked for. Resolves { path, remove }.
 */
export async function selectedProfiles(cameras, lensProfiles = []) {
  requireCameraRaw('The camera and lens profile cases')
  const folder = privateFolder('profiles')
  try {
    const selection = await writeSelection(CAMERA_RAW, folder.path, { adobeNames: cameras, lensProfiles })
    if (selection.unmatchedLensProfiles.length)
      throw new Error(`Camera Raw's folder has no lens profile ${JSON.stringify(selection.unmatchedLensProfiles)}.`)
    const whole = createProfileStore(CAMERA_RAW), selected = createProfileStore(folder.path)
    for (const camera of cameras) {
      const offered = await whole.available(camera)
      if (JSON.stringify(await selected.available(camera)) !== JSON.stringify(offered))
        throw new Error(`The selection offers ${camera} other profiles than Camera Raw does.`)
      for (const name of offered)
        if (!(await selected.blob(camera, name)).equals(await whole.blob(camera, name)))
          throw new Error(`The selection's ${name} for ${camera} differs from Camera Raw's.`)
    }
    return folder
  } catch (error) {
    folder.remove()
    throw error
  }
}
