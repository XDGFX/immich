// The profile selection script (select-profiles.mjs) on a Camera Raw folder of synthetic profiles:
// what it copies, what it reports missing, and that immich-render reads the selection as it reads
// the whole folder. Run: node --test engine/scripts/*.test.mjs
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createProfileStore } from '../render/camera-profiles.mjs'
import { syntheticDCP, syntheticLookXMP, uniformTable } from '../render/synthetic-profiles.mjs'
import { sameCamera, selectProfiles, writeSelection } from './select-profiles.mjs'

const scratch = mkdtempSync(join(tmpdir(), 'select-profiles-test-'))
const dcp = (cameraModel, profileName = 'Adobe Standard') =>
  syntheticDCP({
    cameraModel,
    profileName,
    colorMatrix1: [0.9, -0.3, -0.05, -0.4, 1.2, 0.2, -0.05, 0.12, 0.6],
    hueSatMap: uniformTable(6, 3, 1, [cameraModel.length, 1, 1]),
  })
const look = (name) => syntheticLookXMP({ name, table: uniformTable(4, 3, 2, [name.length, 1, 1]) })
const cameraRaw = join(scratch, 'CameraRaw')
const tree = {
  'CameraProfiles/Adobe Standard/Nikon D3200 Adobe Standard.dcp': dcp('Nikon D3200'),
  'CameraProfiles/Adobe Standard/Nikon D3300 Adobe Standard.dcp': dcp('Nikon D3300'),
  'CameraProfiles/Adobe Standard/Canon EOS 1100D Adobe Standard.dcp': dcp('Canon EOS 1100D'),
  'CameraProfiles/Adobe Standard/Panasonic DC-GH5 Adobe Standard.dcp': dcp('Panasonic DC-GH5'),
  'CameraProfiles/Adobe Standard/Panasonic DC-GH5S Adobe Standard.dcp': dcp('Panasonic DC-GH5S'),
  'CameraProfiles/Adobe Standard/Panasonic DC-GH5 v2.dcp': dcp('Panasonic DC-GH5', 'Adobe Standard v2'),
  'CameraProfiles/Camera/Nikon D3200/Nikon D3200 Camera Standard.dcp': dcp('Nikon D3200', 'Camera Standard'),
  'Settings/Adobe/Profiles/Adobe Raw/Adobe Color.xmp': look('Adobe Color'),
  'Settings/Adobe/Profiles/Adobe Raw/Adobe Vivid.xmp': look('Adobe Vivid'),
  'LensProfiles/1.0/Nikon/Some Lens.lcp': 'not a camera profile',
}
for (const [path, bytes] of Object.entries(tree)) {
  mkdirSync(dirname(join(cameraRaw, path)), { recursive: true })
  writeFileSync(join(cameraRaw, path), bytes)
}
// As Immich's EXIF table records them.
const cameras = [
  ['NIKON CORPORATION', 'NIKON D3200'],
  ['Canon', 'Canon EOS 1100D'],
  ['Panasonic', 'DC-GH5'],
  ['Google', 'Pixel 10'],
]

test('an EXIF camera matches Adobe’s name for it, and not a neighbouring model', () => {
  assert.ok(sameCamera('Nikon D3200', 'NIKON CORPORATION', 'NIKON D3200'))
  assert.ok(sameCamera('Canon EOS 5D Mark III', 'Canon', 'Canon EOS 5D Mark III'))
  assert.ok(sameCamera('Panasonic DC-GH5', 'Panasonic', 'DC-GH5'))
  assert.ok(sameCamera('Sony ILCE-7M3', 'SONY', 'ILCE-7M3'))
  assert.ok(sameCamera('Google Pixel 9 Wide Camera', 'Google', 'Pixel 9'))
  assert.ok(!sameCamera('Panasonic DC-GH5S', 'Panasonic', 'DC-GH5'))
  assert.ok(!sameCamera('Nikon D3300', 'NIKON CORPORATION', 'NIKON D3200'))
  assert.ok(!sameCamera('Canon EOS 1100D', 'NIKON CORPORATION', 'EOS 1100D'))
})

test('the selection is each camera’s Adobe Standard and the Adobe Color look, and names what it missed', async () => {
  const { files, unmatched } = await selectProfiles(cameraRaw, { cameras })
  assert.deepEqual(files, [
    'CameraProfiles/Adobe Standard/Canon EOS 1100D Adobe Standard.dcp',
    'CameraProfiles/Adobe Standard/Nikon D3200 Adobe Standard.dcp',
    'CameraProfiles/Adobe Standard/Panasonic DC-GH5 Adobe Standard.dcp',
    'Settings/Adobe/Profiles/Adobe Raw/Adobe Color.xmp',
  ])
  assert.deepEqual(unmatched, ['Google\tPixel 10'])
  const byName = await selectProfiles(cameraRaw, { adobeNames: ['Nikon D3300'] })
  assert.ok(byName.files.includes('CameraProfiles/Adobe Standard/Nikon D3300 Adobe Standard.dcp'))
})

test('immich-render reads the selection as it reads the whole Camera Raw folder', async () => {
  const selected = join(scratch, 'profiles')
  await writeSelection(cameraRaw, selected, { cameras })
  assert.ok(readdirSync(selected).includes('selection.json'))
  const whole = createProfileStore(cameraRaw), copy = createProfileStore(selected)
  for (const camera of ['Nikon D3200', 'Canon EOS 1100D', 'Panasonic DC-GH5', 'Google Pixel 10']) {
    assert.deepEqual(await copy.available(camera), await whole.available(camera), camera)
    for (const name of ['Adobe Standard', 'Adobe Color'])
      assert.deepEqual(await copy.blob(camera, name), await whole.blob(camera, name), `${camera} ${name}`)
  }
  assert.deepEqual(await copy.available('Nikon D3200'), ['Adobe Standard', 'Adobe Color'])
})

test('it refuses any destination inside any git work tree, and the repository ignores profile files', async () => {
  const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
  // A worktree marks itself with a .git file, a main checkout with a .git folder.
  const worktree = join(scratch, 'worktree'), checkout = join(scratch, 'checkout')
  mkdirSync(worktree)
  writeFileSync(join(worktree, '.git'), 'gitdir: /elsewhere\n')
  mkdirSync(join(checkout, '.git'), { recursive: true })
  for (const to of [join(repo, 'engine', 'build', 'profiles-in-repo'), join(worktree, 'deep', 'profiles'), join(checkout, 'profiles')]) {
    await assert.rejects(writeSelection(cameraRaw, to, { cameras }), /inside the git work tree/, to)
    assert.ok(!existsSync(to), `${to} was not made`)
  }
  for (const file of ['a.dcp', 'b.DCP', 'engine/c.lcp', 'web/d.LCP']) {
    const ignored = spawnSync('git', ['check-ignore', '--no-index', '-q', file], { cwd: repo })
    assert.equal(ignored.status, 0, `${file} is ignored`)
  }
})
