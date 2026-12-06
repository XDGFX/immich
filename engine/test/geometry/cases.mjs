#!/usr/bin/env node
// The geometry stage checked against its second implementation (reference.mjs) on synthetic
// photographs. Writes the cases engine/test/host/geometry_test.cpp runs (engine/scripts/test-stages.sh).
// One line of geometry.txt per case: NAME INPUT_W INPUT_H OUTPUT_W OUTPUT_H SAMPLES TOLERANCE, then
// for each rectangle checked in pieces "x y w h ix iy iw ih" (output rectangle, its input bounds),
// with NAME.in, NAME.values, NAME.table and NAME.expected beside it. Tolerance 0 is bit for bit.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseEngineRequest } from '../../request/engine-request.mjs'
import { geometryPlan, sourceBounds } from '../../request/geometry.mjs'
import { dngWarpModel, lensTable, rw2DistortionModel } from '../../request/lens-model.mjs'
import { lensModelFor } from '../../request/lens.mjs'
import { createLensProfileStore, lcpDigest, readLensProfileBlob } from '../../render/lens-profiles.mjs'
import { syntheticLCP } from '../../render/synthetic-lens-profiles.mjs'
import { render } from './reference.mjs'

const out = resolve(process.argv[2] ?? join(fileURLToPath(new URL('../..', import.meta.url)), 'build', 'geometry-cases'))
rmSync(out, { recursive: true, force: true })
mkdirSync(out, { recursive: true })
const floats = (values) => Buffer.from(Float32Array.from(values).buffer)
const f = Math.fround

/** A smooth photograph (so the stage's float positions and table move values little) with an edge. */
function photograph(w, h) {
  const rgba = new Float32Array(w * h * 4)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = 4 * (y * w + x)
      rgba[i] = f(0.4 + 0.3 * Math.sin(x / 13) * Math.cos(y / 17))
      rgba[i + 1] = f(0.3 + 0.25 * Math.cos((x + y) / 21))
      rgba[i + 2] = f(0.2 + 0.15 * Math.sin(x / 7 + y / 11) + (x > w * 0.6 ? 0.1 : 0))
      rgba[i + 3] = 1
    }
  return rgba
}

const lines = []
function add(name, request, { W = 240, H = 160, scale = 1, model = null, orientation = 1, tolerance = 2e-4, exact = false } = {}) {
  const { crop, lens } = parseEngineRequest(request)
  const table = model ? lensTable(model, lens) : null
  const plan = geometryPlan({ crop, lens }, { photograph: { width: W, height: H }, orientation, model, table, scale })
  const iw = Math.round(W * scale), ih = Math.round(H * scale)
  const input = photograph(iw, ih)
  const expected = render({ input, W, H, scale, frame: plan.frame, output: plan.output, crop, lens, model, orientation })
  writeFileSync(join(out, `${name}.in`), floats(input))
  writeFileSync(join(out, `${name}.values`), floats(plan.values))
  writeFileSync(join(out, `${name}.table`), floats(plan.table ?? []))
  writeFileSync(join(out, `${name}.expected`), floats(expected))
  const { width: ow, height: oh } = plan.output
  const rects = [{ x: 0, y: 0, width: Math.min(17, ow), height: Math.min(11, oh) },
    { x: Math.floor(ow / 2), y: Math.floor(oh / 3), width: Math.min(23, ow - Math.floor(ow / 2)), height: Math.min(9, oh - Math.floor(oh / 3)) },
    { x: ow - Math.min(13, ow), y: oh - Math.min(7, oh), width: Math.min(13, ow), height: Math.min(7, oh) }]
  const pieces = rects.map((r) => {
    const b = sourceBounds(plan, r)
    return [r.x, r.y, r.width, r.height, b.x, b.y, b.width, b.height].join(' ')
  })
  lines.push(`${name} ${iw} ${ih} ${ow} ${oh} ${(plan.table ?? []).length / 4} ${exact ? 0 : tolerance} ${pieces.join(' ')}`)
}

const words = [-5880, 4737, 139, 644, -69, -600, 563, -11263, -423, 590, 434, -45, 3240, 1090, 19858, -10069]
add('crop-exact', { crop: { left: 0.25, top: 0.25, right: 0.75, bottom: 0.75 } }, { tolerance: 1e-6 })
for (const quarterTurns of [1, 2, 3]) add(`turns-${quarterTurns}`, { crop: { quarterTurns } }, { tolerance: 1e-6 })
add('mirror-turns-1', { crop: { quarterTurns: 1, mirror: true } }, { tolerance: 1e-6 })
add('straighten-crop-scaled', { crop: { angle: 7, left: 0.1, top: 0.15, right: 0.85, bottom: 0.9 } }, { scale: 0.5 })
add('straighten-negative-turned', { crop: { quarterTurns: 3, angle: -12, left: 0.2, top: 0.05, right: 0.9, bottom: 0.8 } })
add('rw2-distortion', { lens: { builtIn: true } }, { W: 288, H: 216, model: rw2DistortionModel({ width: 288, height: 216, words }) })
add('dng-warp-off-centre-orientation-6', { lens: { builtIn: true, chromaticAberrationScale: 150 }, crop: { angle: 3, left: 0.05, top: 0.05, right: 0.95, bottom: 0.95 } }, {
  W: 160, H: 240, orientation: 6,
  model: (() => {
    const warp = dngWarpModel({ width: 240, height: 160, centre: [0.53, 0.47], planes: [[0.985, 0.012, 0.002, 0.001], [0.98, 0.013, 0.002, 0.001], [0.975, 0.015, 0.002, 0.001]] })
    return { ...warp, attenuation: (r) => 1 / (1 + 0.3 * (r / 150) ** 2), vignetting: true }
  })(),
})
add('scales-and-manual', { lens: { builtIn: true, distortionScale: 160, vignettingScale: 50, manualDistortion: -40, vignetteAmount: 35, vignetteMidpoint: 20 } }, {
  model: { ...dngWarpModel({ width: 240, height: 160, centre: [0.5, 0.5], planes: [[0.97, 0.02, 0, 0]] }), attenuation: (r) => 1 / (1 + 0.5 * (r / 144) ** 2), vignetting: true },
})
add('vignette-only', { lens: { vignetteAmount: -60, vignetteMidpoint: 70 } }, { scale: 0.75 })
// An Adobe lens profile found by its digest alone: a synthetic .lcp in a profiles folder under a
// name the request does not give, through immich-render's store, its blob and the radial model.
{
  const folder = join(out, 'profiles', 'LensProfiles', '1.0', 'Test Maker')
  mkdirSync(folder, { recursive: true })
  const text = syntheticLCP({
    entries: [{ focalLength: 18, apertureValue: 4, distance: 0.5, sensorFormatFactor: 1.5,
      perspective: { focalLengthX: 0.75, centre: [0.51, 0.49], radial: [-0.08, 0.01, -0.002], tangential: [0.001, -0.001] },
      vignette: { focalLengthX: 0.75, params: [-0.3, 0.05, 0] } }],
  })
  writeFileSync(join(folder, 'Stored Under Another Name - RAW.lcp'), text)
  const digest = lcpDigest(Buffer.from(text))
  const store = createLensProfileStore(join(out, 'profiles'))
  const profile = { source: 'adobe', digest, file: 'What The Request Calls It.lcp' }
  const found = await store.find(profile)
  if (found?.file !== 'Stored Under Another Name - RAW.lcp') throw new Error('the synthetic profile was not found by its digest')
  const adobe = readLensProfileBlob(await store.blob(profile))
  const request = { lens: { profile } }
  const model = lensModelFor(parseEngineRequest(request).lens, { decoded: { width: 240, height: 160 }, lensData: { focalLength: 18, aperture: 4, distance: 0.5 }, adobe })
  if (!model?.distortion || !model.vignetting) throw new Error('the synthetic profile should correct distortion and vignetting')
  add('adobe-profile-by-digest', request, { model })
}
writeFileSync(join(out, 'geometry.txt'), lines.join('\n') + '\n')
console.log(`${lines.length} geometry cases in ${out}`)
