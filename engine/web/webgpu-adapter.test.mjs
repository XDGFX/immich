// Which WebGPU adapters the engine takes (runtime-assets.js webgpuAdapterShortfall): a software one,
// as headless Chromium without GPU access offers, is refused with a reason, as are none and one too
// small for the kernels' bindings.
// Run: node --test engine/web/
import assert from 'node:assert/strict'
import { test } from 'node:test'

let fresh = 0
/** The check, from a module of its own: it asks its adapter once and keeps the answer. */
const shortfall = async (adapter) => {
  const { webgpuAdapterShortfall, WEBGPU_STORAGE_BUFFERS } = await import(
    `../fotufilm/web/src/runtime-assets.js?case=${++fresh}`
  )
  const gpu = { requestAdapter: async () => adapter }
  return { reason: await webgpuAdapterShortfall(gpu), needed: WEBGPU_STORAGE_BUFFERS }
}
const adapter = (info, storage) => ({ info, limits: { maxStorageBuffersPerShaderStage: storage } })

test('a hardware adapter that holds the bindings is taken', async () => {
  const { reason } = await shortfall(adapter({ vendor: 'apple', architecture: 'metal-3', isFallbackAdapter: false }, 10))
  assert.equal(reason, null)
})

test('a software (fallback) adapter is refused, and the reason names it', async () => {
  const { reason } = await shortfall(adapter({ vendor: 'google', architecture: 'swiftshader', isFallbackAdapter: true }, 10))
  assert.match(reason, /software/)
  assert.match(reason, /swiftshader/)
})

test('an adapter with too few storage buffers is refused, and the reason gives both numbers', async () => {
  const { reason, needed } = await shortfall(adapter({ isFallbackAdapter: false }, 4))
  assert.match(reason, new RegExp(`allows 4 .* needs ${needed}`))
})

test('no adapter is refused', async () => {
  const { reason } = await shortfall(null)
  assert.match(reason, /no adapter/)
})
