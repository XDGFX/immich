#!/usr/bin/env node
// Mask weights from the edit model's own definition, for engine/test/host/masks_test.cpp to check
// Immich/Masks.h against (engine/scripts/test-masks.sh). The expected numbers are not restated here:
// each comes from packages/edit-model/src/masks.ts `maskWeight` at the point mask-frame.ts
// `frameToPhoto` gives for the frame pixel's centre.
//
//   node engine/test/masks/cases.mjs OUT_DIRECTORY
//
// The definition is read from the repository's packages/edit-model/src, or from the directory
// $IMMICH_EDIT_MODEL_SRC (holding masks.ts and mask-frame.ts) where this branch has not got it yet.
//
// One line of cases.txt per case, `NAME WIDTH HEIGHT MASKS`, with NAME.blob (the request's masks
// through masks.mjs, float64) and NAME.expected (MASKS planes of WIDTH × HEIGHT, float64).
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseEngineRequest } from '../../request/engine-request.mjs'
import { maskBlob } from '../../request/masks.mjs'

const repository = fileURLToPath(new URL('../../..', import.meta.url))
const source = process.env.IMMICH_EDIT_MODEL_SRC ?? join(repository, 'packages', 'edit-model', 'src')
if (!existsSync(join(source, 'masks.ts')))
  throw new Error(`The edit model's masks.ts is not in ${source}; set IMMICH_EDIT_MODEL_SRC to a directory holding it.`)
const { maskWeight } = await import(pathToFileURL(join(source, 'masks.ts')).href)
const { frameToPhoto } = await import(pathToFileURL(join(source, 'mask-frame.ts')).href)

const out = resolve(process.argv[2] ?? join(repository, 'engine', 'build', 'masks-cases'))
rmSync(out, { recursive: true, force: true })
mkdirSync(out, { recursive: true })
const doubles = (values) => Buffer.from(Float64Array.from(values).buffer)

const pt = (x, y) => ({ x, y })
const stroke = (pts, settings = {}) => ({ size: 20, feather: 60, flow: 100, density: 100, erase: false, ...settings, pts })
const brush = (strokes, rest = {}) => ({ kind: 'brush', op: 'add', invert: false, strokes, ...rest })
const linear = (a, b, rest = {}) => ({ kind: 'linear', op: 'add', invert: false, a, b, ...rest })
const radial = (c, rx, ry, angle, feather, rest = {}) => ({ kind: 'radial', op: 'add', invert: false, c, rx, ry, angle, feather, ...rest })
const mask = (...comps) => ({ adjustments: { exposure: 1 }, comps })
const spiral = (n) =>
  Array.from({ length: n }, (_, i) => pt(0.5 + 0.004 * i * Math.cos(i / 6) / 3, 0.5 + 0.004 * i * Math.sin(i / 6) / 3))
const NO_CROP = { enabled: true, quarterTurns: 0, mirror: false, angle: 0, left: 0, top: 0, right: 1, bottom: 1 }

// Each case: a photograph (full size, turned only by the crop), the frame's pixels as rendered, the
// crop and the masks.
const cases = {
  'linear': { frame: [120, 80], masks: [mask(linear(pt(0.2, 0.1), pt(0.7, 0.8)))] },
  'linear-same-ends': { frame: [40, 30], masks: [mask(linear(pt(0.4, 0.4), pt(0.4, 0.4)), radial(pt(0.5, 0.5), 0.3, 0.3, 0, 50))] },
  'radial-turned': { frame: [120, 90], masks: [mask(radial(pt(0.45, 0.55), 0.35, 0.2, 30, 40))] },
  'radial-hard-and-soft': {
    frame: [96, 96],
    masks: [mask(radial(pt(0.3, 0.3), 0.2, 0.25, -15, 0)), mask(radial(pt(0.7, 0.6), 0.25, 0.3, 75, 100))],
  },
  'brush-curve-flow-density': {
    frame: [128, 96],
    masks: [mask(brush([
      stroke([pt(0.1, 0.2), pt(0.3, 0.5), pt(0.55, 0.35), pt(0.8, 0.7), pt(0.9, 0.4)], { size: 8, feather: 50, flow: 60, density: 70 }),
      stroke([pt(0.2, 0.7), pt(0.6, 0.3)], { size: 10, feather: 80, flow: 40 }),
    ]))],
  },
  'brush-erase-dot-line': {
    frame: [100, 100],
    masks: [mask(brush([
      stroke([pt(0.15, 0.5), pt(0.5, 0.45), pt(0.85, 0.55)], { size: 15, feather: 30 }),
      stroke([pt(0.5, 0.2), pt(0.5, 0.8)], { size: 5, feather: 0, erase: true, density: 60 }),
      stroke([pt(0.3, 0.3)], { size: 6, feather: 100 }),
      stroke([pt(0.7, 0.7)], { size: 4, flow: 50, erase: true }),
    ]))],
  },
  'brush-crossing-no-dabs': {
    frame: [90, 90],
    masks: [mask(brush([stroke([pt(0.2, 0.2), pt(0.8, 0.8), pt(0.8, 0.2), pt(0.2, 0.8), pt(0.5, 0.1)], { size: 9, feather: 40, flow: 70 })]))],
  },
  'brush-large-and-long': {
    frame: [140, 100],
    masks: [mask(brush([
      stroke(spiral(400), { size: 3, feather: 60, flow: 90 }),
      stroke([pt(-0.5, 0.5), pt(0.5, 1.5)], { size: 300, feather: 70 }),
    ]))],
  },
  'ops-each': {
    frame: [120, 80],
    masks: [
      mask(linear(pt(0, 0.5), pt(1, 0.5), { op: 'subtract' }), radial(pt(0.5, 0.5), 0.3, 0.4, 0, 60, { op: 'subtract' })),
      mask(radial(pt(0.4, 0.5), 0.4, 0.4, 0, 50), linear(pt(0.1, 0), pt(0.9, 0), { op: 'intersect' }),
        brush([stroke([pt(0.2, 0.2), pt(0.8, 0.8)], { size: 10 })], { op: 'add', invert: true })),
      mask(brush([stroke([pt(0.3, 0.6), pt(0.7, 0.6)], { size: 20 })], { invert: true }),
        linear(pt(0.5, 0.2), pt(0.5, 0.9), { op: 'intersect', invert: true }),
        radial(pt(0.8, 0.3), 0.15, 0.2, 10, 30, { op: 'subtract', invert: true })),
    ],
  },
  'crop-turned-straightened': {
    photograph: [300, 200],
    crop: { enabled: true, quarterTurns: 1, mirror: true, angle: 7.5, left: 0.15, top: 0.1, right: 0.9, bottom: 0.85 },
    frame: null,
    masks: [mask(radial(pt(0.5, 0.4), 0.3, 0.2, 20, 50), brush([stroke([pt(0.2, 0.2), pt(0.4, 0.7), pt(0.8, 0.6)], { size: 12 })], { op: 'subtract' }))],
  },
  'crop-off-turned': {
    crop: { ...NO_CROP, enabled: false, quarterTurns: 3, mirror: true, left: 0.3 },
    frame: [80, 120],
    masks: [mask(linear(pt(0.1, 0.2), pt(0.6, 0.9)), brush([stroke([pt(0.7, 0.3), pt(0.3, 0.6)], { size: 15 })]))],
  },
  'crop-half-turn': {
    photograph: [100, 60],
    crop: { ...NO_CROP, quarterTurns: 2 },
    masks: [mask(radial(pt(0.3, 0.6), 0.25, 0.3, 45, 70))],
  },
}

const lines = []
for (const [name, spec] of Object.entries(cases)) {
  const crop = spec.crop ?? NO_CROP
  const request = parseEngineRequest({ crop, masks: spec.masks })
  const defaults = parseEngineRequest({})
  const photograph = spec.photograph ? { width: spec.photograph[0], height: spec.photograph[1] } : null
  const blob = maskBlob(request, defaults, { photograph })
  // The frame at full size where the crop cuts one: rounded, as the geometry stage makes it.
  let [width, height] = spec.frame ?? [0, 0]
  const turnedSize = (fw, fh) => {
    if (photograph) return crop.quarterTurns % 2 ? { width: photograph.height, height: photograph.width } : { ...photograph }
    return crop.enabled ? { width: fw, height: fh } : crop.quarterTurns % 2 ? { width: fh, height: fw } : { width: fw, height: fh }
  }
  let scale = 1
  if (photograph) {
    const { frameSize } = await import(pathToFileURL(join(source, 'mask-frame.ts')).href)
    const exact = frameSize({ crop, photo: turnedSize() })
    ;[width, height] = [Math.round(exact.width), Math.round(exact.height)]
    scale = width / exact.width
  }
  const turned = turnedSize(width, height)
  const size = { width: turned.width * scale, height: turned.height * scale }
  const expected = []
  for (const m of request.masks)
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const at = frameToPhoto({ crop, photo: turned }, pt((x + 0.5) / width, (y + 0.5) / height))
        expected.push(maskWeight(m, size, at.x * size.width, at.y * size.height))
      }
  writeFileSync(join(out, `${name}.blob`), doubles(blob))
  writeFileSync(join(out, `${name}.expected`), doubles(expected))
  lines.push(`${name} ${width} ${height} ${request.masks.length}`)
}
writeFileSync(join(out, 'cases.txt'), `${lines.join('\n')}\n`)
console.log(`${lines.length} mask cases in ${out}`)
