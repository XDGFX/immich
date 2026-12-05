#!/usr/bin/env node
// immich-render's own output, through the real container:
//
// 1. The tone curves of Contrast, Whites and Blacks (engine/request/README.md), pinned at stated
//    points. A synthetic grey ramp (stops from mid-grey, -7 to +2.25) is rendered with Film off and
//    one control at ±100; the change each patch takes, in stops, must be the stated one within
//    0.02 stop (the decode of the ramp itself is good to about 0.01). The stated values are the curves' own, worked once from their definitions:
//      Contrast ±100 moves t stops from mid-grey by ±2·tanh(t/4) ([3/2] Padé form);
//      Whites ±100 by ±1.5·smoothstep((t − 1)/3); Blacks ±100 by ±1.5·smoothstep((−2 − t)/4).
//    Every stated point must be measurable, and the unmoved ramp must rise patch by patch.
// 2. 16-bit goldens: requests of the golden set rendered at full size as immich-render answers
//    them (16-bit PNG), compared with goldens kept outside git (engine/goldens/pv1-render.json holds
//    their hashes) in 16-bit codes, failing beyond GOLDEN_CODES.
// 3. A colour film at strength 0 renders Film off exactly, with Contrast, Whites and Blacks moved.
// 4. A black-and-white film at strength 0 is grey (R = G = B).
// 5. With no profiles folder, a raw is offered no camera profile and a profiled render is refused.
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

/**
 * The stated points: [t, change in stops] per control at +100 (−100 is the negative). Every point
 * must be measurable: its patch, moved and unmoved, below the delivery's clip (`CLIP`). A patch's
 * output is 0.18 · 2^(t + change), so t + change must stay under about 2.4: Whites +100 is
 * measurable only to t = 2, Contrast +100 only to t = 1.5.
 */
export const STATED = {
  contrast: [[-7, -1.9284], [-6, -1.8571], [-4, -1.5556], [-2, -0.9316], [-1, -0.4909], [0, 0], [1, 0.4909], [1.5, 0.7202]],
  whites: [[-2, 0], [1, 0], [1.25, 0.0295], [1.5, 0.1111], [1.75, 0.2344], [2, 0.3889]],
  blacks: [[-7, 1.5], [-6, 1.5], [-5, 1.2656], [-4, 0.75], [-3, 0.2344], [-2, 0], [1, 0]],
}
const CLIP = 0.95
/** How far a 16-bit golden may move, in 16-bit codes: a sixteenth of an 8-bit level. */
const GOLDEN_CODES = 16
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
  // The unmoved render must be the ramp: rising patch by patch from the shadows to past mid-grey,
  // so an all-black, all-white or flat render cannot pass as stops of no change.
  const rising = base.every((v, i) => i === 0 || v > base[i - 1])
  const ramped = rising && base[0] < 0.01 && base[RAMP.indexOf(0)] > 0.1 && base.at(-1) < CLIP
  if (!ramped) failed++
  console.log(`${ramped ? 'ok' : 'FAIL'} the unmoved ramp rises from ${base[0].toFixed(4)} to ${base.at(-1).toFixed(4)}${rising ? '' : ', but not patch by patch'}`)
  for (const [control, points] of Object.entries(STATED))
    for (const sign of [1, -1]) {
      const moved = patches(await render('/extra/ramp.png', { film: { enabled: false }, light: { [control]: 100 * sign } }))
      let worst = 0, where = null
      for (const [t, stops] of points) {
        const i = RAMP.indexOf(t)
        if (i < 0) throw new Error(`No ramp patch at t = ${t}.`)
        // A clipped point is a fault of the test's design, not skipped: it would hide any error.
        const error = moved[i] >= CLIP || base[i] >= CLIP || !(moved[i] > 0) ? Infinity : Math.abs(Math.log2(moved[i] / base[i]) - sign * stops)
        if (error > worst) [worst, where] = [error, `t ${t}: ${Math.log2(moved[i] / base[i]).toFixed(4)} for ${(sign * stops).toFixed(4)}, patch ${moved[i].toFixed(4)}`]
      }
      const ok = worst <= 0.02
      if (!ok) failed++
      console.log(`${ok ? 'ok' : 'FAIL'} ${control} ${sign > 0 ? '+' : '-'}100 at its ${points.length} stated points: worst ${worst.toFixed(4)} stops${ok ? '' : ` (${where})`}`)
    }

  // 3. A colour film at strength 0 is Film off, with our tone stages moved (the plain branch
  //    meters as Film off does: engine/request/README.md, film.strength).
  {
    const light = { exposure: 0.3, contrast: 60, whites: -40, blacks: 30 }
    const plain = decodePNG16(await render('/photos/canon.cr2', { film: { stock: 'portra400', strength: 0 }, light }))
    const off = decodePNG16(await render('/photos/canon.cr2', { film: { enabled: false }, light }))
    // Anchors, so two renders equally wrong cannot pass: Film off must take the tone controls,
    // and the film at full strength must differ from Film off.
    const offUntoned = decodePNG16(await render('/photos/canon.cr2', { film: { enabled: false }, light: { exposure: 0.3 } }))
    const film = decodePNG16(await render('/photos/canon.cr2', { film: { stock: 'portra400' }, light }))
    const meanDifference = (a, b) => a.rgb.reduce((sum, v, i) => sum + Math.abs(v - b.rgb[i]), 0) / a.rgb.length / 257
    let largest = 0
    for (let i = 0; i < off.rgb.length; i++) largest = Math.max(largest, Math.abs(plain.rgb[i] - off.rgb[i]))
    const toned = meanDifference(off, offUntoned), filmed = meanDifference(film, off)
    // "Exactly" (engine/request/README.md): not one code apart.
    const ok = plain.width === off.width && largest === 0 && toned > 2 && filmed > 2
    if (!ok) failed++
    console.log(
      `${ok ? 'ok' : 'FAIL'} Portra 400 at strength 0 against Film off, tone moved: max ${largest} of 65535 ` +
        `(the tone moves Film off by ${toned.toFixed(1)} levels on average, the film at 100 by ${filmed.toFixed(1)}; both must be over 2)`,
    )
  }

  // 4. A black-and-white film stays black and white at strength 0: R = G = B everywhere.
  {
    const mono = decodePNG16(await render('/photos/gh5.rw2', { film: { stock: 'trix400', strength: 0 } }))
    let largest = 0, spread = 0
    for (let p = 0; p < mono.rgb.length; p += 3) {
      largest = Math.max(largest, Math.abs(mono.rgb[p] - mono.rgb[p + 1]), Math.abs(mono.rgb[p + 1] - mono.rgb[p + 2]))
      spread = Math.max(spread, mono.rgb[p])
    }
    const ok = largest === 0 && spread > 0
    if (!ok) failed++
    console.log(`${ok ? 'ok' : 'FAIL'} Tri-X 400 at strength 0 is grey: channels differ by at most ${largest} of 65535`)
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
    // In 16-bit codes: a render quantised to 8 bits is up to 128 codes off, so it fails. An
    // 8-bit PNG is refused before decoding, which only reads 16-bit ones.
    const bitDepth = png[24]
    if (bitDepth !== 16) {
      failed++
      console.log(`FAIL 16-bit golden ${file}: immich-render answered a ${bitDepth}-bit PNG`)
      continue
    }
    const want = decodePNG16(readFileSync(join(dir, file))), got = decodePNG16(png)
    let largest = 0
    if (want.width !== got.width || want.height !== got.height) largest = Infinity
    else for (let i = 0; i < want.rgb.length; i++) largest = Math.max(largest, Math.abs(want.rgb[i] - got.rgb[i]))
    const ok = largest <= GOLDEN_CODES
    if (!ok) failed++
    console.log(`${ok ? 'ok' : 'FAIL'} 16-bit golden ${file} (${got.width}x${got.height}, ${bitDepth}-bit): max ${largest} of 65535`)
  }
  // 5. With no profiles folder (this container has none), a raw from a camera Camera Raw has
  // profiles for is offered none, served none, and a render naming one is refused, not drawn as
  // Camera default. Camera default itself is the 16-bit goldens above, unchanged.
  {
    const original = '/photos/d3200.nef'
    const described = await fetch(`http://127.0.0.1:${PORT}/original?path=${encodeURIComponent(original)}`).then((r) => r.json())
    const served = await fetch(`http://127.0.0.1:${PORT}/profile?path=${encodeURIComponent(original)}&name=Adobe%20Standard`)
    const refused = await fetch(`http://127.0.0.1:${PORT}/render`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ original, request: { cameraProfile: 'Adobe Standard', film: { enabled: false } } }),
    })
    const results = [
      described.cameraModel === 'Nikon D3200',
      JSON.stringify(described.cameraProfiles) === '[]',
      served.status === 404 && (await served.json()).error === 'profile-unavailable',
      refused.status === 422 && (await refused.json()).error === 'profile-unavailable',
    ]
    const ok = results.every(Boolean)
    if (!ok) failed++
    console.log(`${ok ? 'ok' : 'FAIL'} no profiles folder: ${described.cameraModel} offered ${JSON.stringify(described.cameraProfiles)}, /profile ${served.status}, a profiled render ${refused.status}`)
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
