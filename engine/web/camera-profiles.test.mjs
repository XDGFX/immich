// The browser engine's camera profiles (camera-profiles.js) with the worker step faked: every
// refusal is a CameraProfileError with its code, never a render without the profile.
// Run: node --test engine/web/
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CameraProfileError, createCameraProfiles } from './camera-profiles.js'

const raw = () => ({ raw: { colors: 3, data: new Float32Array(12) }, cameraColour: { matrix: [1, 0, 0, 0, 1, 0, 0, 0, 1], neutral: [1, 1, 1] } })
const refusal = (code) => (error) => error instanceof CameraProfileError && error.code === code
const blob = () => new Uint8Array([73, 77, 67, 80])

test('an unknown profile name, or an original that is not a float colour raw, is refused when the blob is set', () => {
  const profiles = createCameraProfiles(async () => ({}))
  assert.throws(() => profiles.set(raw(), 'Adobe Vivid', blob()), refusal('profile-unavailable'))
  const notRaw = [{ linear: { data: new Float32Array(16), colors: 4 } }, { raw: { colors: 1, data: new Float32Array(4) }, cameraColour: {} },
    { raw: { colors: 3, data: new Uint16Array(12) }, cameraColour: {} }, { raw: { colors: 3, data: new Float32Array(12) } }, null]
  for (const image of notRaw) assert.throws(() => profiles.set(image, 'Adobe Standard', blob()), refusal('profile-unavailable'))
  assert.throws(() => profiles.set(raw(), 'Adobe Standard', 'not bytes'), TypeError)
})

test('a render naming a profile with no blob set is refused, and nothing is applied', async () => {
  let applied = 0
  const profiles = createCameraProfiles(async () => applied++)
  const image = raw()
  await assert.rejects(profiles.profiled(image, 'Adobe Standard'), refusal('profile-unavailable'))
  profiles.set(image, 'Adobe Standard', blob())
  await assert.rejects(profiles.profiled(image, 'Adobe Color'), refusal('profile-unavailable'))
  assert.equal(applied, 0)
})

test('a refused blob rejects as profile-invalid, and is tried again rather than kept', async () => {
  let calls = 0
  const profiles = createCameraProfiles(async (_image, name) => {
    calls++
    throw new CameraProfileError('profile-invalid', name, `${name}: the blob ends inside its matrices`)
  })
  const image = raw()
  profiles.set(image, 'Adobe Color', blob())
  await assert.rejects(profiles.profiled(image, 'Adobe Color'), refusal('profile-invalid'))
  await assert.rejects(profiles.profiled(image, 'Adobe Color'), refusal('profile-invalid'))
  assert.equal(calls, 2)
})

test('one profiled copy per original, made once per profile, and dropped when its blob is replaced', async () => {
  const applied = []
  const profiles = createCameraProfiles(async (image, name, bytes) => (applied.push([name, new Uint8Array(bytes)[0]]), { profiled: name }))
  const image = raw()
  const given = blob()
  profiles.set(image, 'Adobe Standard', given)
  profiles.set(image, 'Adobe Color', blob())
  given[0] = 0 // the blob was copied when set
  assert.deepEqual(await profiles.profiled(image, 'Adobe Standard'), { profiled: 'Adobe Standard' })
  await profiles.profiled(image, 'Adobe Standard')
  await profiles.profiled(image, 'Adobe Color')
  await profiles.profiled(image, 'Adobe Standard')
  profiles.set(image, 'Adobe Standard', blob())
  await profiles.profiled(image, 'Adobe Standard')
  assert.deepEqual(applied, [['Adobe Standard', 73], ['Adobe Color', 73], ['Adobe Standard', 73], ['Adobe Standard', 73]])
})
