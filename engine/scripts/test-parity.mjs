#!/usr/bin/env node
// The parity test (spec #27, seam 3): the golden set (engine/goldens/sets.mjs), plus a synthetic
// JPEG that tests chroma subsampling at an odd size, rendered at full size by the browser build
// (web/static/engine, in Playwright's Chromium) on both of its developers, WebGPU and the CPU's wasm
// SIMD, and by the real immich-render container, compared sample by sample. Each case fails if a
// developer did not run as asked or if any sample is more than one 8-bit level from the
// container's. It also checks the as-shot white both report, that a page load and first render
// fetch only the packs they use, and that Immich's thumbnail code keeps a real render's colour.
//
//   node engine/scripts/test-parity.mjs [--only NAME] [--keep] [--reuse]
//                                       [--original FILE --request JSON]
//
// --keep leaves the container running (as immich-render-parity on 127.0.0.1:3011); --reuse renders
// with it if it is running and was built from the current tree, and refuses otherwise.
// --original and --request render one request of your own (FILE in the fixtures' originals).
// Needs engine/scripts/build-wasm.sh to have run, Docker, the fixtures (engine/scripts/fixtures.mjs)
// and the server's node_modules (sharp, for the thumbnail check and the synthetic JPEG).
import { spawnSync } from 'node:child_process'
import { createServer, request as httpRequest } from 'node:http'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { fixturesDir, requireFixtures } from './fixtures.mjs'
import { goldenSet } from '../goldens/sets.mjs'
import { decodePNG16 } from '../render/png16.mjs'
import { selectedProfiles } from './camera-raw.mjs'

const engine = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repo = resolve(engine, '..')
const bundle = join(repo, 'web', 'static', 'engine')
const args = process.argv.slice(2)
const keep = args.includes('--keep')
const only = args.includes('--only') ? args[args.indexOf('--only') + 1] : null
const CONTAINER = 'immich-render-parity'
const PORT = 3011
const MAX_LEVELS = 1
// The film grain model on a colour film: its grain differs between the native and the browser
// builds in a few samples (engine/README.md, "Known gaps"), so its case allows that and no more.
const FILM_GRAIN_ON_COLOUR = { maxLevels: 8, mean: 0.1 }
const BACKENDS = ['webgpu', 'simd']

function fail(message) {
  console.error(message)
  process.exit(1)
}

/**
 * POST /render without fetch's five-minute wait for headers: a full-size render on a busy machine
 * can take longer, and the container sets no limit of its own. Resolves { ok, status, text(),
 * arrayBuffer() } as fetch's response does for what this script reads.
 */
function postRender(body) {
  return new Promise((done, failed) => {
    const sent = httpRequest(`http://127.0.0.1:${PORT}/render`, { method: 'POST', headers: { 'content-type': 'application/json' } }, (response) => {
      const chunks = []
      response.on('data', (chunk) => chunks.push(chunk))
      response.on('error', failed)
      response.on('end', () => {
        const bytes = Buffer.concat(chunks)
        done({
          ok: response.statusCode >= 200 && response.statusCode < 300,
          status: response.statusCode,
          text: async () => bytes.toString('utf8'),
          arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length),
        })
      })
    })
    sent.on('error', failed)
    sent.end(body)
  })
}
if (!existsSync(join(bundle, 'immich-engine.js'))) fail('Run engine/scripts/build-wasm.sh first.')
requireFixtures({ goldens: false })
// Both hosts' Lensfun data and the goldens' must be one commit: the bundle's converted data, the
// pin the container is built at (the Dockerfile's), and what the Lensfun goldens were approved with.
{
  const pins = {
    bundle: (() => {
      try {
        return JSON.parse(readFileSync(join(bundle, 'lensfun', 'index.json'), 'utf8')).source.commit
      } catch {
        return null
      }
    })(),
    container: readFileSync(join(engine, 'docker', 'Dockerfile'), 'utf8').match(/ARG LENSFUN_COMMIT=(\w+)/)?.[1] ?? null,
    goldens: [...new Set(JSON.parse(readFileSync(join(engine, 'goldens', 'pv1.json'), 'utf8')).goldens.map((g) => g.lensfunCommit).filter(Boolean))].join(',') || null,
  }
  if (new Set(Object.values(pins)).size !== 1 || !pins.bundle)
    fail(`The Lensfun data differs between the bundle, the container's pin and the goldens (${JSON.stringify(pins)}): ` +
      'build the bundle again (build-wasm.sh) and approve the goldens again (goldens.mjs approve), then rerun this.')
}
const sharp = createRequire(join(repo, 'server', 'package.json'))('sharp')
const out = join(engine, 'build', 'parity')
const synthetic = join(out, 'synthetic')
mkdirSync(synthetic, { recursive: true })

// A JPEG nobody photographed: an odd size, 4:2:0 chroma, a deterministic pattern of hard colour
// edges and gradients, so both decoders' upsampling and edge handling meet (spec #27 asks for one
// JPEG decoder on both sides; this is the case that would show two).
async function syntheticJPEG() {
  const width = 1999, height = 1333
  const pixels = Buffer.alloc(width * height * 3)
  let seed = 12345
  const random = () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 16) / 65536
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 3
      const block = ((x >> 5) + (y >> 5)) % 3
      pixels[i] = block === 0 ? 230 : (x * 255) / width
      pixels[i + 1] = block === 1 ? 40 : (y * 255) / height
      pixels[i + 2] = block === 2 ? 200 : 255 * random()
    }
  const path = join(synthetic, 'odd-420.jpg')
  writeFileSync(path, await sharp(pixels, { raw: { width, height, channels: 3 } }).jpeg({ quality: 85, chromaSubsampling: '4:2:0' }).toBuffer())
  return 'odd-420.jpg'
}

const adHoc = args.includes('--request')
  ? [{ name: 'ad-hoc', original: args[args.indexOf('--original') + 1], request: JSON.parse(args[args.indexOf('--request') + 1]) }]
  : null
const cases =
  adHoc ??
  [
    ...(await goldenSet(1)).map(({ name, original, request, cameraModel }) => ({ name, original, request, cameraModel })),
    { name: 'synthetic-odd-420-jpg--portra400', original: await syntheticJPEG(), synthetic: true, request: { film: { stock: 'portra400' } } },
    // Request version 6's film settings and print paper, which solve the film's profile again on
    // both hosts; and settings a film does not offer, which both leave out (README.md, "Version 6").
    ...[
      ['d3200.nef', 'portra400-push-2-bleach-half-expired-5', { stock: 'portra400', push: 2, bleach: 0.5, expired: 5 }],
      ['gh5.rw2', 'trix400-film-grain-heavy-mottle', { stock: 'trix400', grainModel: 'film', grainMottle: 'heavy', grainSize: 1.5 }],
      ['canon.cr2', 'gold200-film-grain-colour-30', { stock: 'gold200', grainModel: 'film', colourGrain: 0.3 }, FILM_GRAIN_ON_COLOUR],
      ['pixel10.dng', 'portra400-paper-endura', { stock: 'portra400', medium: 'endura-premier' }],
      ['dji.dng', 'velvia50-paper-ilfochrome', { stock: 'velvia50', medium: 'ilfochrome-cps-1k' }],
      ['gh5.rw2', 'acros100-not-offered', { stock: 'acros100', push: 2, bleach: 1, colourGrain: 0.2, grainModel: 'film' }],
    ].map(([file, look, film, tolerance]) => ({
      name: `${file.replace('.', '-')}--${look}`,
      original: file,
      request: { requestVersion: 6, film },
      ...(tolerance ? { tolerance } : {}),
    })),
    // The 1:1 view: the browser renders only a region of the full-size frame (render's `region`),
    // which must be that part of immich-render's whole frame: the scene pass over the region and
    // its reach, the film's tiles with their apron, the vignette at its place in the frame.
    {
      name: 'd3200-nef--detail-region',
      original: 'd3200.nef',
      request: { film: { enabled: false }, sharpening: { amount: 80, radius: 1, detail: 30, masking: 20 }, noiseReduction: { luminance: 40, colour: 30 }, light: { texture: 30 } },
      region: { x: 2600, y: 1700, width: 900, height: 600 },
    },
    {
      name: 'gh5-rw2--portra400-presence-region',
      original: 'gh5.rw2',
      request: { film: { stock: 'portra400' }, light: { clarity: 40, dehaze: 30 }, vignette: { amount: -40 }, effects: { halation: { amount: 20 } }, sharpening: { amount: 60 } },
      region: { x: 0, y: 0, width: 700, height: 500 },
    },
    // A region of a cropped, straightened frame with built-in lens correction, touching the frame's
    // right and bottom edges: the geometry for that part alone, then everything after it.
    {
      name: 'gh5-rw2--crop-lens-region',
      original: 'gh5.rw2',
      request: { requestVersion: 4, film: { stock: 'portra400' }, lens: { builtIn: true }, crop: { angle: 4, left: 0.1, top: 0.1, right: 0.9, bottom: 0.9 }, sharpening: { amount: 50 } },
      corner: { width: 600, height: 400 },
    },
    // Off the origin, with the stages that depend on where a pixel is in the frame (the vignette,
    // our grain's pattern, the grids of clarity, dehaze and halation).
    {
      name: 'canon-cr2--position-region',
      original: 'canon.cr2',
      request: { film: { enabled: false }, light: { clarity: -30, dehaze: 25 }, vignette: { amount: -50, roundness: -100, style: 'colour-priority', highlights: 50 }, grain: { amount: 40 }, effects: { halation: { amount: 15, radius: 80 } }, seed: 7 },
      region: { x: 1500, y: 1100, width: 800, height: 600 },
    },
    // Touching the frame's right and bottom edges (`corner`: the region's size, placed there once
    // the browser knows the frame), on a JPEG: the scene pass from the browser's 8-bit decode.
    {
      name: 'd3200-jpg--scene-pass-corner-region',
      original: 'd3200.jpg',
      request: { film: { stock: 'portra400' }, light: { texture: -40, clarity: 35 }, sharpening: { amount: 70, masking: 10 }, noiseReduction: { luminance: 25, colour: 30 }, vignette: { amount: -45 }, grain: { amount: 25 }, seed: 2 },
      corner: { width: 640, height: 480 },
    },
    // Masks of all three kinds, each operation, light, colour, effects and detail, on the whole
    // frame of an orientation-6 DNG under a film.
    {
      name: 'pixel10-dng--portra400-masks-whole-frame',
      original: 'pixel10.dng',
      request: {
        requestVersion: 5,
        film: { stock: 'portra400' },
        masks: [
          {
            adjustments: { exposure: 0.7, contrast: 30, temp: 25, clarity: 40, sharpness: 60 },
            comps: [
              { kind: 'brush', strokes: [
                { size: 16, feather: 60, flow: 70, pts: [{ x: 0.1, y: 0.3 }, { x: 0.4, y: 0.35 }, { x: 0.7, y: 0.3 }] },
                { size: 6, feather: 20, erase: true, pts: [{ x: 0.4, y: 0.2 }, { x: 0.4, y: 0.45 }] },
              ] },
              { kind: 'linear', op: 'intersect', a: { x: 0.8, y: 0.5 }, b: { x: 0.5, y: 0.5 } },
            ],
          },
          {
            adjustments: { exposure: -0.6, saturation: -40, colourHue: 210, colourSat: 40, texture: 30, noise: 40 },
            comps: [
              { kind: 'radial', invert: true, c: { x: 0.5, y: 0.6 }, rx: 0.35, ry: 0.25, angle: 25, feather: 60 },
              { kind: 'linear', op: 'subtract', a: { x: 0.5, y: 1 }, b: { x: 0.5, y: 0.8 } },
            ],
          },
        ],
      },
    },
    // A region at the frame's corner that a brush stroke and a gradient cross, with a local clarity
    // and sharpness whose reach runs past the region: it must match that part of the whole frame.
    {
      name: 'd3200-nef--masks-corner-region',
      original: 'd3200.nef',
      request: {
        requestVersion: 5,
        film: { enabled: false },
        masks: [
          {
            adjustments: { exposure: 0.8, clarity: 50, sharpness: 70 },
            comps: [{ kind: 'brush', strokes: [{ size: 10, feather: 50, flow: 80, pts: [{ x: 0.8, y: 0.95 }, { x: 0.92, y: 0.9 }, { x: 1.05, y: 0.97 }] }] }],
          },
          { adjustments: { exposure: -0.7, temp: -30, dehaze: 30 }, comps: [{ kind: 'linear', a: { x: 0.85, y: 0.8 }, b: { x: 0.98, y: 0.98 } }] },
        ],
      },
      corner: { width: 800, height: 600 },
    },
  ].filter((c) => !only || c.name === only)
if (!cases.length) fail(`No parity case is called ${only}.`)

// The real container, as deployed: built from the repo, 2 GB, the originals read only.
const docker = (...command) => spawnSync('docker', command, { encoding: 'utf8' })
const render = (...command) => spawnSync(join(engine, 'scripts', 'render.sh'), command, { encoding: 'utf8' })
let reuse = false
if (args.includes('--reuse')) {
  const running = docker('inspect', CONTAINER, '--format', '{{ index .Config.Labels "immich.render.source" }}').stdout.trim()
  const current = render('source').stdout.trim()
  if (running !== current)
    fail(`--reuse: the running ${CONTAINER} was built from ${running || 'nothing'}, the tree is ${current}. Run without --reuse.`)
  reuse = true
}
if (!reuse) docker('stop', CONTAINER)
// The camera profile cases: the container reads a profiles folder select-profiles.mjs made from
// Camera Raw's (checked to give what the whole folder gives), so the selection is under test too.
const profileCameras = [...new Set(cases.filter((c) => c.request.cameraProfile).map((c) => c.cameraModel))]
// An Adobe lens profile case: the same folder carries the .lcp it names, and the browser is handed
// the blob the container serves for it (GET /lens-profile), as the app does.
const adobeLens = (c) => (c.request.lens?.enabled !== false && c.request.lens?.profile?.source === 'adobe' ? c.request.lens.profile : null)
const lensProfiles = cases.map(adobeLens).filter(Boolean).map(({ file, digest }) => ({ file, digest }))
let profiles = null
if ((profileCameras.length || lensProfiles.length) && !reuse) {
  try {
    profiles = await selectedProfiles(profileCameras, lensProfiles)
  } catch (error) {
    fail(error.message)
  }
}
const films = [...new Set(cases.map((c) => c.request.film?.enabled !== false && c.request.film?.stock).filter(Boolean))]
// Where the time goes, reported at the end.
const timing = { start: performance.now(), container: 0, compile: 0, server: 0, webgpu: 0, simd: 0, compare: 0 }
const since = (t) => (performance.now() - t) / 1000
let mark = performance.now()
if (!reuse) {
  const started = spawnSync(join(engine, 'scripts', 'render.sh'), ['run', CONTAINER, String(PORT), join(fixturesDir(), 'originals'), ...(profiles ? [profiles.path] : [])], {
    stdio: 'inherit',
    env: { ...process.env, IMMICH_RENDER_FILMS: films.join(','), IMMICH_RENDER_EXTRA_ORIGINALS: synthetic },
  })
  if (started.status) fail('immich-render did not start.')
}
timing.container = since(mark)
mark = performance.now()
const renderUrl = `http://127.0.0.1:${PORT}`
console.log(`Waiting for immich-render to compile ${films.join(', ')} and Film off…`)
for (let tries = 0; ; tries++) {
  const health = await fetch(`${renderUrl}/health`).then((r) => r.json(), () => null)
  if (health?.status === 'ready') break
  if (tries > 900) fail(`immich-render never became ready: ${JSON.stringify(health)}`)
  await new Promise((r) => setTimeout(r, 1000))
}
timing.compile = since(mark)
const containerPath = (c) => (c.synthetic ? `/extra/${c.original}` : `/photos/${c.original}`)

// The page's side: the bundle and the originals served, its renders posted back in pieces.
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
  else if (path.startsWith('/extra/')) file = join(synthetic, path.slice('/extra/'.length))
  if (!file || ![bundle, fixturesDir(), synthetic].some((root) => file.startsWith(root)) || !existsSync(file)) {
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
const pages = {}
const fetched = new Map()
try {
  for (const backend of BACKENDS) {
    const page = await browser.newPage()
    // The CPU's developer is what a browser without WebGPU gets: hide it from that page.
    if (backend === 'simd') await page.addInitScript(() => Object.defineProperty(navigator, 'gpu', { value: undefined }))
    if (backend === 'webgpu')
      page.on('requestfinished', async (request) => {
        const path = new URL(request.url()).pathname
        if (!path.startsWith('/engine/')) return
        fetched.set(path.slice('/engine/'.length), (await request.sizes().catch(() => null))?.responseBodySize ?? 0)
      })
    await page.goto('http://127.0.0.1:5198/')
    pages[backend] = page
  }
  // The real bundle's camera profile refusals (engine/web/camera-profiles.test.mjs tests them with
  // the worker faked): each must be a CameraProfileError with its code, never Camera default.
  const profileCase = cases.find((c) => c.request.cameraProfile)
  if (profileCase) {
    const refusals = await pages.simd.evaluate(
      async ({ raw, jpeg }) => {
        const engine = await import('/engine/immich-engine.js')
        const open = async (path) => engine.openOriginal(new File([await (await fetch(path)).blob()], path.split('/').pop()))
        const code = async (run) => {
          try {
            await run()
            return 'none'
          } catch (error) {
            return error instanceof engine.CameraProfileError ? error.code : `${error.name}: ${error.message}`
          }
        }
        const image = await open(raw), photo = await open(jpeg)
        const session = engine.createSession()
        const request = { cameraProfile: 'Adobe Standard', film: { enabled: false } }
        return {
          unknownName: await code(() => engine.setCameraProfile(image, 'Adobe Vivid', new Uint8Array(8))),
          notRaw: await code(() => engine.setCameraProfile(photo, 'Adobe Standard', new Uint8Array(8))),
          noBlob: await code(() => engine.render(session, image, request, { maxEdge: 256 })),
          refusedBlob: await code(async () => {
            engine.setCameraProfile(image, 'Adobe Standard', new TextEncoder().encode('IMCP cut short'))
            await engine.render(session, image, request, { maxEdge: 256 })
          }),
        }
      },
      { raw: `/originals/${profileCase.original}`, jpeg: '/originals/d3200.jpg' },
    )
    const expected = { unknownName: 'profile-unavailable', notRaw: 'profile-unavailable', noBlob: 'profile-unavailable', refusedBlob: 'profile-invalid' }
    const ok = JSON.stringify(refusals) === JSON.stringify(expected)
    if (!ok) failed++
    console.log(`${ok ? 'ok' : 'FAIL'} the bundle's camera profile refusals: ${JSON.stringify(refusals)}`)
  }
  let first = true
  for (const c of cases) {
    mark = performance.now()
    const response = await postRender(JSON.stringify({ original: containerPath(c), request: c.request }))
    if (!response.ok) {
      console.log(`FAIL ${c.name}: immich-render answered ${response.status} ${await response.text()}`)
      failed++
      continue
    }
    const png = Buffer.from(await response.arrayBuffer())
    timing.server += since(mark)
    writeFileSync(join(out, `${c.name}.png`), png)
    const failedBefore = failed
    const container = decodePNG16(png)
    const described = await fetch(`${renderUrl}/original?path=${encodeURIComponent(containerPath(c))}`).then((r) => r.json())
    // A profile case: the container names the camera as the case does and offers the profile; the
    // browser is handed the blob the container serves, as the app does.
    let blob = null
    if (c.request.cameraProfile) {
      if (described.cameraModel !== c.cameraModel || !described.cameraProfiles?.includes(c.request.cameraProfile)) {
        console.log(`FAIL ${c.name}: immich-render reports ${described.cameraModel} with ${JSON.stringify(described.cameraProfiles)}`)
        failed++
        continue
      }
      const served = await fetch(
        `${renderUrl}/profile?path=${encodeURIComponent(containerPath(c))}&name=${encodeURIComponent(c.request.cameraProfile)}`,
      )
      blob = Buffer.from(await served.arrayBuffer()).toString('base64')
    }
    let lensBlob = null
    const lensProfile = adobeLens(c)
    if (lensProfile) {
      const query = new URLSearchParams({ path: containerPath(c), ...(lensProfile.file ? { file: lensProfile.file } : {}), ...(lensProfile.digest ? { digest: lensProfile.digest } : {}) })
      const served = await fetch(`${renderUrl}/lens-profile?${query}`)
      if (!served.ok) {
        console.log(`FAIL ${c.name}: immich-render serves no lens profile (${served.status})`)
        failed++
        continue
      }
      lensBlob = Buffer.from(await served.arrayBuffer()).toString('base64')
    }
    for (const backend of BACKENDS) {
      const key = `${c.name}--${backend}`
      // The engine starts on the CPU and moves to WebGPU once its warm-up has compiled the kernel
      // families, so a WebGPU render is asked for until one runs there (a minute at most).
      let browserSide
      mark = performance.now()
      for (let attempt = 0; attempt < 30; attempt++) {
        results.delete(key)
        browserSide = await pages[backend].evaluate(
          async ({ key, original, request, blob, lensBlob, region, corner }) => {
            const engine = await import('/engine/immich-engine.js')
            globalThis.session ??= engine.createSession()
            const bytes = await (await fetch(original)).blob()
            const image = await engine.openOriginal(new File([bytes], original.split('/').pop()))
            if (blob) engine.setCameraProfile(image, request.cameraProfile, Uint8Array.from(atob(blob), (ch) => ch.charCodeAt(0)))
            if (lensBlob) engine.setLensProfile(image, request.lens.profile, Uint8Array.from(atob(lensBlob), (ch) => ch.charCodeAt(0)))
            if (corner) {
              const frame = engine.frameSize(image, request)
              region = { x: frame.width - corner.width, y: frame.height - corner.height, ...corner }
            }
            const rendered = await engine.render(globalThis.session, image, request, region ? { region, bitDepth: 16 } : { maxEdge: 1 << 20, bitDepth: 16 })
            // In pieces: Playwright copies each request's body through its protocol as one string.
            const raw = new Uint8Array(rendered.pixels.buffer, rendered.pixels.byteOffset, rendered.pixels.byteLength)
            for (let at = 0; at < raw.length; at += 8 << 20)
              await fetch(`/result/${key}`, { method: 'POST', body: raw.slice(at, at + (8 << 20)) })
            return { width: rendered.width, height: rendered.height, backend: rendered.backend, white: engine.asShotWhite(image), orientation: engine.orientation(image), region }
          },
          { key, original: c.synthetic ? `/extra/${c.original}` : `/originals/${c.original}`, request: c.request, blob, lensBlob, region: c.region ?? null, corner: c.corner ?? null },
        )
        if (browserSide.backend === backend) break
        await new Promise((r) => setTimeout(r, 2000))
      }
      timing[backend] += since(mark)
      mark = performance.now()
      const label = `${c.name} on ${backend}`
      if (browserSide.backend !== backend) {
        console.log(`FAIL ${label}: the browser developed on ${browserSide.backend}`)
        failed++
        continue
      }
      const sameWhite = JSON.stringify([browserSide.white, described.asShotWhite].map((w) => w && [Math.fround(w.x), Math.fround(w.y)]))
      if (new Set(JSON.parse(sameWhite).map((w) => JSON.stringify(w))).size !== 1) {
        console.log(`FAIL ${label}: as-shot white ${JSON.stringify(browserSide.white)} in the browser, ${JSON.stringify(described.asShotWhite)} from immich-render`)
        failed++
      }
      if (browserSide.orientation !== described.orientation) {
        console.log(`FAIL ${label}: orientation ${browserSide.orientation} in the browser, ${described.orientation} from immich-render`)
        failed++
      }
      // A region case compares that part of the container's frame.
      const area = browserSide.region ?? { x: 0, y: 0, width: container.width, height: container.height }
      if (c.corner && (area.x + area.width !== container.width || area.y + area.height !== container.height)) {
        console.log(`FAIL ${label}: the corner region ${JSON.stringify(area)} does not reach the edges of ${container.width}x${container.height}`)
        failed++
        continue
      }
      if (area.width !== browserSide.width || area.height !== browserSide.height || area.x + area.width > container.width || area.y + area.height > container.height) {
        console.log(`FAIL ${label}: ${browserSide.width}x${browserSide.height} in the browser, ${JSON.stringify(area)} of ${container.width}x${container.height} from immich-render`)
        failed++
        continue
      }
      // Both sides' 16-bit renders, each rounded to 8 bits: the browser's preview adds a triangular
      // dither of one step when it quantises to 8 bits, which would hide or fake a level either way.
      const posted = results.get(key)
      // Exactly the frame's 16-bit RGBA: a short buffer would compare as NaN, which passes.
      if (posted?.length !== area.width * area.height * 8) {
        console.log(`FAIL ${label}: the browser posted ${posted?.length ?? 0} bytes for ${area.width}x${area.height} RGBA16`)
        failed++
        continue
      }
      const pixels = new Uint16Array(posted.buffer, posted.byteOffset, posted.length / 2)
      const eight = (v) => Math.round((v * 255) / 65535)
      const maxLevels = c.tolerance?.maxLevels ?? MAX_LEVELS
      let largest = 0, over = 0, sum = 0
      for (let p = 0, n = area.width * area.height; p < n; p++)
        for (let ch = 0; ch < 3; ch++) {
          const at = (area.y + Math.floor(p / area.width)) * container.width + area.x + (p % area.width)
          const d = Math.abs(eight(pixels[p * 4 + ch]) - eight(container.rgb[at * 3 + ch]))
          if (d > largest) largest = d
          if (d > maxLevels) over++
          sum += d
        }
      results.delete(key)
      timing.compare += since(mark)
      const samples = area.width * area.height * 3
      const ok = largest <= maxLevels && (c.tolerance?.mean === undefined || sum / samples <= c.tolerance.mean)
      if (!ok) {
        failed++
        writeFileSync(join(out, `${key}.browser.rgba16`), posted)
      }
      console.log(
        `${ok ? 'ok' : 'FAIL'} ${label} (${browserSide.region ? `${area.width}x${area.height} at ${area.x},${area.y} of ` : ''}${container.width}x${container.height}): max ${largest} levels, ` +
          `${over} samples over ${maxLevels} (${((100 * over) / samples).toFixed(4)}%), mean ${(sum / samples).toFixed(4)}` +
          (c.tolerance ? ` (its own tolerance: max ${maxLevels}, mean ${c.tolerance.mean})` : ''),
      )
    }
    // A case that passed keeps no full-size PNG (the whole set's are gigabytes), but the first
    // case's, which the thumbnail check reads, and every ad-hoc case's.
    if (failed === failedBefore && !first && !adHoc) rmSync(join(out, `${c.name}.png`), { force: true })
    if (first && !adHoc) {
      first = false
      // The first render: the stock index, the films' warm-up packs and this film's own.
      const packs = [...fetched.keys()].filter((path) => /^packs\/[^/]+\.pack$/.test(path))
      const allPacks = readdirSync(join(bundle, 'packs')).filter((file) => file.endsWith('.pack')).length
      const megabytes = (paths) => (paths.reduce((sum, path) => sum + (fetched.get(path) ?? 0), 0) / 1e6).toFixed(1)
      const allowed = new Set([`packs/${c.request.film?.stock}.pack`, 'packs/gold200.pack', 'packs/trix400.pack'])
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

if (!keep) {
  docker('stop', CONTAINER)
  profiles?.remove()
} else if (profiles) console.log(`The container reads the profiles selected into ${profiles.path}; remove it after.`)
if (failed) fail(`\n${failed} parity check(s) failed.`)
const seconds = (v) => `${Math.round(v)} s`
console.log(
  `\n[time] image build and container start ${seconds(timing.container)}, film compile ${seconds(timing.compile)}, ` +
    `immich-render's renders ${seconds(timing.server)}, browser WebGPU ${seconds(timing.webgpu)}, browser SIMD ${seconds(timing.simd)}, ` +
    `comparing ${seconds(timing.compare)}; in all ${seconds(since(timing.start))}`,
)
console.log(`\nBrowser and immich-render agree: ${cases.length} cases, each on ${BACKENDS.join(' and ')}.`)

async function checkThumbnails(path) {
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
  const P3_TO_SRGB = [1.2249, -0.2247, 0, -0.042, 1.0419, 0, -0.0197, -0.0786, 1.0979]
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
