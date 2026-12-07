// Immich fork: bundles engine/web/immich-engine.js with Fotufilm's browser engine and its runtime
// assets (engine/fotufilm/web/public, built by engine/scripts/build-wasm.sh) for the web app,
// served from /engine/. Uses the Vite that Fotufilm's web package pins. Run through
// engine/scripts/bundle-web.sh.
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { WEBGPU_STORAGE_BUFFERS } from '../fotufilm/web/src/runtime-assets.js'

const here = (path) => fileURLToPath(new URL(path, import.meta.url))

// The WebGPU module's kernels, each a WGSL module whose storage buffers are declared before its
// @compute entry: the most any binds must be what the engine checks an adapter for.
{
  const wgsl = readFileSync(here('../fotufilm/web/public/fotufilm-webgpu.wasm')).toString('latin1')
  const entries = [...wgsl.matchAll(/@compute/g)].map((m) => m.index)
  const most = Math.max(...entries.map((at, i) => (wgsl.slice(entries[i - 1] ?? 0, at).match(/var<storage/g) ?? []).length))
  if (!entries.length) throw new Error('The WebGPU module has no kernels to check.')
  if (most > WEBGPU_STORAGE_BUFFERS)
    throw new Error(`The WebGPU kernels bind up to ${most} storage buffers, more than WebGPU's default of ${WEBGPU_STORAGE_BUFFERS} (runtime-assets.js WEBGPU_STORAGE_BUFFERS).`)
  console.log(`The WebGPU module's ${entries.length} kernels bind at most ${most} storage buffers.`)
}
const fotufilmWeb = createRequire(here('../fotufilm/web/package.json'))
const { build } = await import(pathToFileURL(fotufilmWeb.resolve('vite')).href)

await build({
  configFile: false,
  root: here('.'),
  base: '/engine/',
  publicDir: here('../fotufilm/web/public'),
  logLevel: 'warn',
  build: {
    outDir: here('../../web/static/engine'),
    emptyOutDir: true,
    target: 'es2022',
    lib: { entry: here('immich-engine.js'), formats: ['es'], fileName: () => 'immich-engine.js' },
  },
  worker: { format: 'es' },
})
