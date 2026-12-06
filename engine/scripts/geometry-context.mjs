// What a golden with a crop or a lens correction is translated with (engine-request.mjs
// fotufilmRequest's context), on this Mac: its original's full size (from the Linux render driver),
// its lens data (lens-builtin.mjs, from the file), and the Adobe lens profile (from Camera Raw's
// folder, camera-raw.mjs) or Lensfun lens (from converted data: IMMICH_ENGINE_LENSFUN, default the
// browser build's copy of the render image's, engine/fotufilm/web/public/lensfun) it names. Nothing
// derived is kept.
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseEngineRequest } from '../request/engine-request.mjs'
import { readLensData } from '../request/lens-builtin.mjs'
import { lensProfileBlob, lcpDigest, parseLCP, readLensProfileBlob } from '../render/lens-profiles.mjs'
import { createLensfunStore } from '../render/lensfun-store.mjs'
import { CAMERA_RAW, requireCameraRaw } from './camera-raw.mjs'
import { fixturesDir } from './fixtures.mjs'

const engine = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const lensfunFolder = () => process.env.IMMICH_ENGINE_LENSFUN || join(engine, 'fotufilm', 'web', 'public', 'lensfun')

/** Whether a request renders through a Lensfun lens. */
export const usesLensfun = (request) => {
  const { lens } = parseEngineRequest(request)
  return lens.enabled && lens.profile?.source === 'lensfun'
}

/** The Lensfun commit the converted data here was made from (its index.json), or null without it. */
export function lensfunCommit(folder = lensfunFolder()) {
  try {
    return JSON.parse(readFileSync(join(folder, 'index.json'), 'utf8')).source?.commit ?? null
  } catch {
    return null
  }
}

/** Whether a request's crop or lens asks the geometry stage for anything. */
export function needsGeometry(request) {
  const { crop, lens } = parseEngineRequest(request)
  return !!((crop.enabled && (crop.quarterTurns || crop.mirror || crop.angle || crop.left || crop.top || crop.right !== 1 || crop.bottom !== 1)) ||
    lens.builtIn || (lens.enabled && lens.profile) || lens.vignetteAmount || lens.manualDistortion)
}

/** Full sizes of originals (names in the fixtures' originals), from the render driver in the linux image. */
export function originalSizes(names) {
  if (!names.length) return new Map()
  const run = spawnSync(join(engine, 'scripts', 'docker.sh'), ['linux', '/engine/build/linux/render', '--size', ...names.map((n) => `/fixtures/originals/${n}`)], { encoding: 'utf8' })
  if (run.status !== 0) throw new Error(`The render driver could not size the originals: ${run.stderr}`)
  const sizes = new Map()
  for (const line of run.stdout.split('\n')) {
    const [word, path, width, height] = line.split(' ')
    if (word === 'size') sizes.set(basename(path), { width: Number(width), height: Number(height) })
  }
  return sizes
}

async function findLensProfile(profile) {
  requireCameraRaw('Goldens with an Adobe lens profile')
  const root = join(CAMERA_RAW, 'LensProfiles', '1.0')
  for (const maker of await readdir(root, { withFileTypes: true })) {
    if (!maker.isDirectory()) continue
    for (const file of await readdir(join(root, maker.name))) {
      if (!file.endsWith('.lcp')) continue
      const bytes = readFileSync(join(root, maker.name, file))
      if ((profile.digest && lcpDigest(bytes) === profile.digest.toUpperCase()) || (!profile.digest && file === profile.file))
        return readLensProfileBlob(lensProfileBlob(parseLCP(bytes.toString('utf8'), { make: maker.name })))
    }
  }
  throw new Error(`No Adobe lens profile ${profile.file ?? profile.digest} in ${root}.`)
}

/** The context for one golden's request, given the sizes originalSizes found and the render's long edge. */
export async function geometryContext(golden, sizes) {
  const { lens } = parseEngineRequest(golden.request)
  const lensData = readLensData(new Uint8Array(readFileSync(join(fixturesDir(), 'originals', golden.original))))
  const context = { photograph: sizes.get(golden.original), maxEdge: golden.maxEdge, lensData }
  const profile = lens.enabled ? lens.profile : null
  if (profile?.source === 'adobe') context.adobe = await findLensProfile(profile)
  if (profile?.source === 'lensfun') {
    const folder = lensfunFolder()
    const model = await createLensfunStore(folder).modelFor({ cameraMake: lensData.make, cameraModel: lensData.model }, profile.maker, profile.model)
    if (!model) throw new Error(`No Lensfun lens ${profile.maker} ${profile.model} in ${folder} (engine/scripts/build-wasm.sh copies it there).`)
    context.lensfun = model
  }
  return context
}
