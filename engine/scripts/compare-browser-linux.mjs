#!/usr/bin/env node
// Renders the process-version goldens' requests with the browser engine (web/static/engine, in
// Playwright's Chromium) and compares each with its golden from the Linux host library. It
// reports; it does not gate: browser-Linux parity is a later ticket's test.
//
//   node engine/scripts/compare-browser-linux.mjs [--cpu] [--only FILE]
//
// --cpu hides WebGPU from the page, so the engine develops on its wasm SIMD path.
import { createServer } from 'node:http'
import { readFileSync, existsSync } from 'node:fs'
import { dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { goldenManifests, fixturesDir, requireFixtures } from './fixtures.mjs'

const engine = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const bundle = join(engine, '..', 'web', 'static', 'engine')
const args = process.argv.slice(2)
const cpu = args.includes('--cpu')
const only = args.includes('--only') ? args[args.indexOf('--only') + 1] : null
if (!existsSync(join(bundle, 'immich-engine.js'))) {
  console.error('Run engine/scripts/build-wasm.sh first.')
  process.exit(1)
}
requireFixtures()

const types = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.json': 'application/json', '.html': 'text/html' }
const server = createServer((request, response) => {
  const path = decodeURIComponent(new URL(request.url, 'http://x').pathname)
  let file = null
  if (path === '/') file = null
  else if (path.startsWith('/engine/')) file = join(bundle, path.slice('/engine/'.length))
  else if (path.startsWith('/fixtures/')) file = join(fixturesDir(), path.slice('/fixtures/'.length))
  if (path === '/') {
    response.setHeader('content-type', 'text/html')
    return response.end('<!doctype html><title>compare</title>')
  }
  if (!file || !file.startsWith(bundle) && !file.startsWith(fixturesDir()) || !existsSync(file)) {
    response.statusCode = 404
    return response.end()
  }
  response.setHeader('content-type', types[extname(file)] ?? 'application/octet-stream')
  response.end(readFileSync(file))
}).listen(5197, '127.0.0.1')

const web = join(engine, 'fotufilm', 'web')
const { chromium } = await import(pathToFileURL(join(web, 'node_modules', 'playwright', 'index.mjs')).href)
const browser = await chromium.launch({ args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--enable-gpu'] })
let worst = 0
try {
  const page = await browser.newPage()
  page.on('console', (message) => message.text().startsWith('[engine]') && console.log(`  page: ${message.text()}`))
  if (cpu) await page.addInitScript(() => Object.defineProperty(navigator, 'gpu', { value: undefined }))
  await page.goto('http://127.0.0.1:5197/')
  for (const manifest of goldenManifests())
    for (const golden of manifest.goldens) {
      if (only && golden.file !== only) continue
      const result = await page.evaluate(
        async ({ original, golden, edit, maxEdge }) => {
          const engine = await import('/engine/immich-engine.js')
          globalThis.session ??= engine.createSession()
          const bytes = await (await fetch(`/fixtures/originals/${original}`)).blob()
          const image = await engine.openOriginal(new File([bytes], original))
          const rendered = await engine.render(globalThis.session, image, edit, { maxEdge })
          const bitmap = await createImageBitmap(await (await fetch(golden)).blob(), {
            colorSpaceConversion: 'none',
            premultiplyAlpha: 'none',
          })
          const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
          const context = canvas.getContext('2d', { colorSpace: 'display-p3' })
          context.drawImage(bitmap, 0, 0)
          const expected = context.getImageData(0, 0, bitmap.width, bitmap.height, { colorSpace: 'display-p3' }).data
          if (bitmap.width !== rendered.width || bitmap.height !== rendered.height)
            return { backend: rendered.backend, size: `${rendered.width}x${rendered.height} vs ${bitmap.width}x${bitmap.height}` }
          let largest = 0, differing = 0, sum = 0
          for (let i = 0; i < expected.length; i++) {
            if (i % 4 === 3) continue
            const d = Math.abs(expected[i] - rendered.pixels[i])
            largest = Math.max(largest, d)
            differing += d > 1
            sum += d
          }
          const samples = (expected.length / 4) * 3
          return { backend: rendered.backend, largest, over1: differing / samples, mean: sum / samples }
        },
        {
          original: golden.original,
          golden: `/fixtures/goldens/pv${manifest.processVersion}/${golden.file}`,
          edit: golden.request.edit,
          maxEdge: golden.maxEdge,
        },
      )
      if (result.size) console.log(`${golden.file}: ${result.backend}, size differs ${result.size}`)
      else {
        worst = Math.max(worst, result.largest)
        console.log(
          `${golden.file}: ${result.backend}, max ${result.largest} levels, ${(100 * result.over1).toFixed(2)}% of samples over 1, mean ${result.mean.toFixed(2)}`,
        )
      }
    }
} finally {
  await browser.close()
  server.close()
}
console.log(`largest difference: ${worst} levels`)
