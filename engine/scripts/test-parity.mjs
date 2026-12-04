#!/usr/bin/env node
// The parity test (spec #27, seam 3): the parity set (engine/request/parity.mjs) rendered at full
// size by the browser build (web/static/engine, in Playwright's Chromium) and by the real
// immich-render container, compared sample by sample. It fails if any sample is more than one 8-bit
// level apart. It also passes one render through Immich's own thumbnail code (sharp, as
// server/src/repositories/media.repository.ts drives it) and fails if the thumbnail's colour moved.
//
//   node engine/scripts/test-parity.mjs [--cpu] [--only NAME] [--keep] [--reuse] [--original FILE --request JSON [--repeat N]]
//
// --cpu hides WebGPU from the page so the browser develops on its wasm SIMD path. --keep leaves the
// container running afterwards (as immich-render-parity on 127.0.0.1:3011), and --reuse renders
// with it if it is already running. Needs
// engine/scripts/build-wasm.sh to have run, Docker, and the fixtures (engine/scripts/fixtures.mjs).
import { spawnSync } from 'node:child_process'
import { createServer } from 'node:http'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { fixturesDir, requireFixtures } from './fixtures.mjs'
import { paritySet } from '../request/parity.mjs'
import { decodePNG16 } from '../render/png16.mjs'

const engine = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repo = resolve(engine, '..')
const bundle = join(repo, 'web', 'static', 'engine')
const args = process.argv.slice(2)
const cpu = args.includes('--cpu')
const keep = args.includes('--keep')
const only = args.includes('--only') ? args[args.indexOf('--only') + 1] : null
const CONTAINER = 'immich-render-parity'
const PORT = 3011
const MAX_LEVELS = 1

function fail(message) {
  console.error(message)
  process.exit(1)
}
if (!existsSync(join(bundle, 'immich-engine.js'))) fail('Run engine/scripts/build-wasm.sh first.')
requireFixtures({ goldens: false })
// --original FILE --request JSON renders one request of your own instead of the set.
const adHoc = args.includes('--request')
  ? Array.from({ length: Number(args.includes('--repeat') ? args[args.indexOf('--repeat') + 1] : 1) }, (_, i) => ({
      name: `ad-hoc-${i + 1}`,
      original: args[args.indexOf('--original') + 1],
      request: JSON.parse(args[args.indexOf('--request') + 1]),
    }))
  : null
const cases = adHoc ?? (await paritySet()).filter((c) => !only || c.name === only)
const out = join(engine, 'build', 'parity')
mkdirSync(out, { recursive: true })

// The real container, as deployed: built from the repo, 2 GB, the originals read only.
const docker = (...command) => spawnSync('docker', command, { encoding: 'utf8' })
const reuse = args.includes('--reuse') && (await fetch(`http://127.0.0.1:${PORT}/health`).then((r) => r.ok, () => false))
if (!reuse) docker('stop', CONTAINER)
const films = [...new Set(cases.map((c) => c.request.film?.enabled !== false && c.request.film?.stock).filter(Boolean))]
const started = reuse ? { status: 0 } : spawnSync(join(engine, 'scripts', 'render.sh'), ['run', CONTAINER, String(PORT), join(fixturesDir(), 'originals')], {
  stdio: 'inherit',
  env: { ...process.env, IMMICH_RENDER_FILMS: films.join(',') },
})
if (started.status) fail('immich-render did not start.')
const renderUrl = `http://127.0.0.1:${PORT}`
console.log(`Waiting for immich-render to compile ${films.join(', ')} and Film off…`)
for (let tries = 0; ; tries++) {
  const health = await fetch(`${renderUrl}/health`).then((r) => r.json(), () => null)
  if (health?.status === 'ready') break
  if (tries > 900) fail(`immich-render never became ready: ${JSON.stringify(health)}`)
  await new Promise((r) => setTimeout(r, 1000))
}

// The page's side: the bundle and the originals served, its renders posted back.
const results = new Map()
const types = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.json': 'application/json' }
const server = createServer((request, response) => {
  const path = decodeURIComponent(new URL(request.url, 'http://x').pathname)
  if (request.method === 'POST' && path.startsWith('/result/')) {
    const chunks = []
    request.on('data', (chunk) => chunks.push(chunk))
    request.on('end', () => {
      const key = path.slice('/result/'.length)
      results.set(key, Buffer.concat([results.get(key) ?? Buffer.alloc(0), ...chunks]))
      response.end()
    })
    return
  }
  if (path === '/') {
    response.setHeader('content-type', 'text/html')
    return response.end('<!doctype html><title>parity</title>')
  }
  let file = null
  if (path.startsWith('/engine/')) file = join(bundle, path.slice('/engine/'.length))
  else if (path.startsWith('/originals/')) file = join(fixturesDir(), 'originals', path.slice('/originals/'.length))
  if (!file || (!file.startsWith(bundle) && !file.startsWith(fixturesDir())) || !existsSync(file)) {
    response.statusCode = 404
    return response.end()
  }
  response.setHeader('content-type', types[extname(file)] ?? 'application/octet-stream')
  response.end(readFileSync(file))
}).listen(5198, '127.0.0.1')

const { chromium } = await import(pathToFileURL(join(engine, 'fotufilm', 'web', 'node_modules', 'playwright', 'index.mjs')).href)
// The flags Fotufilm's WebGPU gate launches Chromium with (engine/README.md).
const browser = await chromium.launch({ args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--enable-gpu'] })
let failed = 0
try {
  const page = await browser.newPage()
  // What the page fetches from the bundle: a film's pack only when a render uses it.
  const fetched = new Map()
  page.on('requestfinished', async (request) => {
    const path = new URL(request.url()).pathname
    if (!path.startsWith('/engine/')) return
    const size = (await request.sizes().catch(() => null))?.responseBodySize ?? 0
    fetched.set(path.slice('/engine/'.length), size)
  })
  if (cpu) await page.addInitScript(() => Object.defineProperty(navigator, 'gpu', { value: undefined }))
  await page.goto('http://127.0.0.1:5198/')
  for (const { name, original, request } of cases) {
    const browserSide = await page.evaluate(
      async ({ name, original, request }) => {
        const engine = await import('/engine/immich-engine.js')
        globalThis.session ??= engine.createSession()
        const bytes = await (await fetch(`/originals/${original}`)).blob()
        const image = await engine.openOriginal(new File([bytes], original))
        const rendered = await engine.render(globalThis.session, image, request, { maxEdge: 1 << 20, bitDepth: 16 })
        // In pieces: Playwright copies each request's body through its protocol as one string.
        const raw = new Uint8Array(rendered.pixels.buffer, rendered.pixels.byteOffset, rendered.pixels.byteLength)
        for (let at = 0; at < raw.length; at += 8 << 20)
          await fetch(`/result/${name}`, { method: 'POST', body: raw.slice(at, at + (8 << 20)) })
        return { width: rendered.width, height: rendered.height, backend: rendered.backend, white: engine.asShotWhite(image) }
      },
      { name, original, request },
    )
    const response = await fetch(`${renderUrl}/render`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ original: `/photos/${original}`, request }),
    })
    if (!response.ok) {
      console.log(`${name}: immich-render answered ${response.status} ${await response.text()}`)
      failed++
      continue
    }
    const png = Buffer.from(await response.arrayBuffer())
    writeFileSync(join(out, `${name}.png`), png)
    const server16 = decodePNG16(png)
    if (server16.width !== browserSide.width || server16.height !== browserSide.height) {
      console.log(`${name}: size ${browserSide.width}x${browserSide.height} in the browser, ${server16.width}x${server16.height} from immich-render`)
      failed++
      continue
    }
    // The as-shot white both report for the original (the edit model converts Lightroom's white
    // balance against it), read by the same decoder on both sides, so equal to float precision.
    const described = await fetch(`${renderUrl}/original?path=${encodeURIComponent(`/photos/${original}`)}`).then((r) => r.json())
    const whites = [browserSide.white, described.asShotWhite]
    if (JSON.stringify(whites.map((w) => w && [Math.fround(w.x), Math.fround(w.y)])) !== JSON.stringify(whites.map((w) => w && [Math.fround(w.x), Math.fround(w.y)]).reverse())) {
      console.log(`FAIL ${name}: as-shot white ${JSON.stringify(browserSide.white)} in the browser, ${JSON.stringify(described.asShotWhite)} from immich-render`)
      failed++
    }
    // Both sides' 16-bit renders, each rounded to 8 bits: the browser's preview adds a triangular
    // dither of one step when it quantises to 8 bits, which would hide or fake a level either way.
    const posted = results.get(name)
    const pixels = new Uint16Array(posted.buffer, posted.byteOffset, posted.length / 2)
    const eight = (v) => Math.round((v * 255) / 65535)
    writeFileSync(join(out, `${name}.browser.rgba16`), posted)
    let largest = 0, over = 0, sum = 0
    for (let p = 0, n = server16.width * server16.height; p < n; p++)
      for (let c = 0; c < 3; c++) {
        const d = Math.abs(eight(pixels[p * 4 + c]) - eight(server16.rgb[p * 3 + c]))
        if (d > largest) largest = d
        if (d > MAX_LEVELS) over++
        sum += d
      }
    const samples = server16.width * server16.height * 3
    const verdict = largest > MAX_LEVELS ? 'FAIL' : 'ok'
    if (verdict === 'FAIL') failed++
    console.log(
      `${verdict} ${name} (${browserSide.backend}, ${server16.width}x${server16.height}, ${response.headers.get('x-immich-render-milliseconds')} ms): ` +
        `max ${largest} levels, ${over} samples over ${MAX_LEVELS} (${((100 * over) / samples).toFixed(4)}%), mean ${(sum / samples).toFixed(4)}`,
    )
    results.delete(name)
    if (name === cases[0].name) {
      // The first render: the stock index, the films' warm-up packs and this film's own.
      const packs = [...fetched.keys()].filter((path) => /^packs\/[^/]+\.pack$/.test(path))
      const allPacks = readdirSync(join(bundle, 'packs')).filter((file) => file.endsWith('.pack')).length
      const megabytes = (paths) => (paths.reduce((sum, path) => sum + (fetched.get(path) ?? 0), 0) / 1e6).toFixed(1)
      const film = request.film?.stock
      const allowed = new Set([`packs/${film}.pack`, 'packs/gold200.pack', 'packs/trix400.pack'])
      const ok = packs.every((path) => allowed.has(path))
      if (!ok) failed++
      console.log(
        `${ok ? 'ok' : 'FAIL'} the first render fetched ${packs.length} of ${allPacks} packs (${megabytes(packs)} MB: ${packs.join(', ')}); ` +
          `${fetched.size} bundle files, ${megabytes([...fetched.keys()])} MB in all`,
      )
    }
  }
} finally {
  await browser.close()
  server.close()
}

// Immich's thumbnail code on a real render: a Display P3 thumbnail and an sRGB one must both show
// the render's colour, converted rather than re-labelled.
const thumbnailCase = cases.find((c) => existsSync(join(out, `${c.name}.png`)))
if (thumbnailCase) failed += await checkThumbnails(join(out, `${thumbnailCase.name}.png`))

if (!keep) docker('stop', CONTAINER)
if (failed) fail(`\n${failed} parity check(s) failed.`)
console.log('\nBrowser and immich-render agree.')

async function checkThumbnails(path) {
  const sharp = createRequire(join(repo, 'server', 'package.json'))('sharp')
  const source = decodePNG16(readFileSync(path))
  // MediaRepository.decodeImage, then generateThumbnail, as the edited-thumbnail job calls them.
  const thumbnail = async (colorspace) => {
    const pipeline = colorspace === 'srgb' ? 'srgb' : 'rgb16'
    const decoded = await sharp(readFileSync(path), { failOn: 'error', limitInputPixels: false, unlimited: true })
      .pipelineColorspace(pipeline)
      .withIccProfile(colorspace)
      .raw()
      .toBuffer({ resolveWithObject: true })
    const resized = await sharp(decoded.data, { raw: decoded.info, unlimited: true })
      .pipelineColorspace('scrgb')
      .resize(1440, 1440, { fit: 'outside', withoutEnlargement: true })
      .raw()
      .toBuffer({ resolveWithObject: true })
    const jpeg = await sharp(resized.data, { raw: resized.info })
      .pipelineColorspace(pipeline)
      .withIccProfile(colorspace)
      .jpeg({ quality: 90, chromaSubsampling: '4:4:4' })
      .toBuffer()
    // As a viewer shows it: through the thumbnail's own profile, to sRGB.
    return sharp(jpeg).toColourspace('srgb').raw().toBuffer({ resolveWithObject: true })
  }
  const linear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
  const encode = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055)
  // Display P3 to sRGB, both D65: the standard matrices composed.
  const P3_TO_SRGB = [1.2249, -0.2247, 0, -0.0420, 1.0419, 0, -0.0197, -0.0786, 1.0979]
  const expected = (r, g, b) => {
    const [lr, lg, lb] = [r, g, b].map(linear)
    return [0, 3, 6].map((i) => encode(Math.min(1, Math.max(0, P3_TO_SRGB[i] * lr + P3_TO_SRGB[i + 1] * lg + P3_TO_SRGB[i + 2] * lb))))
  }
  let failures = 0
  for (const colorspace of ['p3', 'srgb']) {
    const { data, info } = await thumbnail(colorspace)
    // Means over a grid of blocks, so resampling and JPEG leave the comparison alone.
    const grid = 12
    let worst = 0
    for (let by = 0; by < grid; by++)
      for (let bx = 0; bx < grid; bx++) {
        const mean = (width, height, get) => {
          const sums = [0, 0, 0]
          let n = 0
          for (let y = Math.floor((by * height) / grid); y < Math.floor(((by + 1) * height) / grid); y++)
            for (let x = Math.floor((bx * width) / grid); x < Math.floor(((bx + 1) * width) / grid); x++, n++)
              get(x, y).forEach((v, c) => (sums[c] += v))
          return sums.map((s) => s / n)
        }
        const want = mean(source.width, source.height, (x, y) => {
          const i = (y * source.width + x) * 3
          return expected(source.rgb[i] / 65535, source.rgb[i + 1] / 65535, source.rgb[i + 2] / 65535).map((v) => v * 255)
        })
        const got = mean(info.width, info.height, (x, y) => {
          const i = (y * info.width + x) * info.channels
          return [data[i], data[i + 1], data[i + 2]]
        })
        worst = Math.max(worst, ...want.map((v, c) => Math.abs(v - got[c])))
      }
    const ok = worst <= 3
    if (!ok) failures++
    console.log(`${ok ? 'ok' : 'FAIL'} Immich ${colorspace} thumbnail of ${path.split('/').pop()}: block means within ${worst.toFixed(2)} levels`)
  }
  return failures
}
