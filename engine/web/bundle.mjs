// Immich fork: bundles engine/web/immich-engine.js with Fotufilm's browser engine and its runtime
// assets (engine/fotufilm/web/public, built by engine/scripts/build-wasm.sh) for the web app,
// served from /engine/. Uses the Vite that Fotufilm's web package pins. Run through
// engine/scripts/bundle-web.sh.
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = (path) => fileURLToPath(new URL(path, import.meta.url))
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
