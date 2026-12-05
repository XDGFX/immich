#!/usr/bin/env node
// immich-render's own output, through the real container:
//
// 1. The tone curves of Contrast, Whites and Blacks (engine/request/README.md), pinned at stated
//    points. A synthetic grey ramp (stops from mid-grey, -7 to +2.25) is rendered with Film off and
//    one control at ±100; the change each patch takes, in stops, must be the stated one within
//    0.02 stop (the decode of the ramp itself is good to about 0.01). The stated values are the curves' own, worked once from their definitions:
//      Contrast ±100 moves t stops from mid-grey by ±2·tanh(t/4) ([3/2] Padé form);
//      Whites ±100 by ±1.5·smoothstep((t − 1)/3); Blacks ±100 by ±1.5·smoothstep((−2 − t)/4).
// 2. 16-bit goldens: requests of the golden set rendered at full size as immich-render answers
//    them (16-bit PNG), compared with goldens kept outside git (engine/goldens/pv1-render.json holds
//    their hashes), failing beyond one 8-bit level.
//
//   node engine/scripts/test-render.mjs           # both
//   node engine/scripts/test-render.mjs approve   # (re)write the 16-bit goldens: see goldens.mjs
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { fixturesDir, goldenDir, requireFixtures, sha256 } from './fixtures.mjs'
import { goldenSet } from '../goldens/sets.mjs'
import { decodePNG16, encodePNG16 } from '../render/png16.mjs'

const engine = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const CONTAINER = 'immich-render-test'
const PORT = 3012
const approve = process.argv[2] === 'approve'
const out = join(engine, 'build', 'render-test')
const extra = join(out, 'extra')
mkdirSync(extra, { recursive: true })
requireFixtures({ goldens: false })

/** The stated points: [t, change in stops] per control at +100 (−100 is the negative). */
export const STATED = {
  contrast: [[-7, -1.9284], [-6, -1.8571], [-4, -1.5556], [-2, -0.9316], [-1, -0.4909], [0, 0], [1, 0.4909], [2, 0.9316]],
  whites: [[-2, 0], [1, 0], [2, 0.3889], [2.25, 0.5729]],
  blacks: [[-7, 1.5], [-6, 1.5], [-4, 0.75], [-2, 0], [1, 0]],
}
const RAMP = Array.from({ length: 38 }, (_, i) => -7 + i * 0.25) // -7 … +2.25 stops
const PATCH = 16

async function ramp() {
  const width = RAMP.length * PATCH, height = PATCH
  const pixels = Buffer.alloc(width * height * 8)
  const samples = new Uint16Array(pixels.buffer, pixels.byteOffset, width * height * 4)
  const encode = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055)
  RAMP.forEach((t, i) => {
    const code = Math.round(encode(0.18 * 2 ** t) * 65535)
    for (let y = 0; y < height; y++)
      for (let x = i * PATCH; x < (i + 1) * PATCH; x++) samples.set([code, code, code, 65535], (y * width + x) * 4)
  })
  const parts = []
  for await (const part of encodePNG16({ width, height, pixels })) parts.push(part)
  writeFileSync(join(extra, 'ramp.png'), Buffer.concat(parts))
}

const docker = (...command) => spawnSync('docker', command, { encoding: 'utf8' })
async function startContainer(films) {
  docker('stop', CONTAINER)
  const started = spawnSync(join(engine, 'scripts', 'render.sh'), ['run', CONTAINER, String(PORT), join(fixturesDir(), 'originals')], {
    stdio: 'inherit',
    env: { ...process.env, IMMICH_RENDER_FILMS: films.join(','), IMMICH_RENDER_EXTRA_ORIGINALS: extra },
  })
  if (started.status) throw new Error('immich-render did not start.')
  for (let tries = 0; tries < 900; tries++) {
    const health = await fetch(`http://127.0.0.1:${PORT}/health`).then((r) => r.json(), () => null)
    if (health?.status === 'ready') return
    await new Promise((r) => setTimeout(r, 1000))
  }
  throw new Error('immich-render never became ready.')
}

async function render(original, request) {
  const response = await fetch(`http://127.0.0.1:${PORT}/render`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ original, request }),
  })
  if (!response.ok) throw new Error(`immich-render answered ${response.status}: ${await response.text()}`)
  return Buffer.from(await response.arrayBuffer())
}

let failed = 0
await ramp()
const set = (await goldenSet(1)).filter((golden) => ['d3200-jpg--portra400', 'pixel10-dng--portra400-light-colour-grade', 'd3200-jpg--film-off-grade'].includes(golden.name))
await startContainer([...new Set(set.map((g) => g.request.film?.stock).filter(Boolean))])
try {
  // 1. The curves.
  const linear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
  const patches = (png) => {
    const image = decodePNG16(png)
    return RAMP.map((_, i) => linear(image.rgb[((PATCH / 2) * image.width + i * PATCH + PATCH / 2) * 3 + 1] / 65535))
  }
  const base = patches(await render('/extra/ramp.png', { film: { enabled: false } }))
  for (const [control, points] of Object.entries(STATED))
    for (const sign of [1, -1]) {
      const moved = patches(await render('/extra/ramp.png', { film: { enabled: false }, light: { [control]: 100 * sign } }))
      let worst = 0, where = null
      for (const [t, stops] of points) {
        const i = RAMP.indexOf(t)
        if (moved[i] >= 0.95 || base[i] >= 0.95) continue // clipped by the delivery
        const measured = Math.log2(moved[i] / base[i])
        const error = Math.abs(measured - sign * stops)
        if (error > worst) [worst, where] = [error, `t ${t}: ${measured.toFixed(4)} for ${(sign * stops).toFixed(4)}`]
      }
      const ok = worst <= 0.02
      if (!ok) failed++
      console.log(`${ok ? 'ok' : 'FAIL'} ${control} ${sign > 0 ? '+' : '-'}100 at its stated points: worst ${worst.toFixed(4)} stops${ok ? '' : ` (${where})`}`)
    }

  // 2. The 16-bit goldens.
  const manifestPath = join(engine, 'goldens', 'pv1-render.json')
  const manifest = approve ? { goldens: [] } : JSON.parse(readFileSync(manifestPath, 'utf8'))
  const dir = join(goldenDir(1), '..', 'pv1-render')
  mkdirSync(dir, { recursive: true })
  for (const golden of set) {
    const file = `${golden.name}.png`
    const png = await render(`/photos/${golden.original}`, golden.request)
    writeFileSync(join(out, file), png)
    if (approve) {
      copyFileSync(join(out, file), join(dir, file))
      manifest.goldens.push({ file, original: golden.original, request: golden.request, sha256: sha256(join(dir, file)) })
      console.log(`approved ${file}`)
      continue
    }
    const kept = manifest.goldens.find((g) => g.file === file)
    if (!kept || !existsSync(join(dir, file)) || sha256(join(dir, file)) !== kept.sha256) {
      console.log(`FAIL ${file}: no golden, or it does not match its hash`)
      failed++
      continue
    }
    const want = decodePNG16(readFileSync(join(dir, file))), got = decodePNG16(png)
    let largest = 0
    if (want.width !== got.width || want.height !== got.height) largest = Infinity
    else for (let i = 0; i < want.rgb.length; i++) largest = Math.max(largest, Math.abs(Math.round((want.rgb[i] * 255) / 65535) - Math.round((got.rgb[i] * 255) / 65535)))
    const ok = largest <= 1
    if (!ok) failed++
    console.log(`${ok ? 'ok' : 'FAIL'} 16-bit golden ${file} (${got.width}x${got.height}): max ${largest} levels`)
  }
  if (approve) {
    manifest.comment = '16-bit goldens: requests of the golden set as immich-render answers them, full size. The PNGs are outside git (engine/scripts/fixtures.mjs); this lists their originals, requests and hashes.'
    writeFileSync(manifestPath, JSON.stringify({ comment: manifest.comment, processVersion: 1, goldens: manifest.goldens }, null, 2) + '\n')
  }
} finally {
  docker('stop', CONTAINER)
}
if (failed) {
  console.error(`\n${failed} check(s) failed.`)
  process.exit(1)
}
console.log('\nimmich-render renders as stated and as approved.')
