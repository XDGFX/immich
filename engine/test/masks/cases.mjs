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
import { DETAIL_FIELDS, detailParameters } from '../../request/immich-controls.mjs'
import { LOCAL_FIELDS, localValues, maskBlob } from '../../request/masks.mjs'
import { scenePass } from '../stages/reference.mjs'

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

// The scene pass with masks, for engine/test/host/detail_test.cpp: the expected frame from the
// stages' second implementation (engine/test/stages/reference.mjs), its weights from maskWeight. One
// line of detail.txt per case, as engine/test/stages/cases.mjs writes them, with NAME.masks beside.
const floats = (values) => Buffer.from(Float32Array.from(values).buffer)
let seed = 35
const random = () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 2 ** 32
/** Smooth light with edges, a bright window, noise in every channel and a little negative light. */
function scene(width, height) {
  const rgba = new Float32Array(width * height * 4)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = 4 * (y * width + x)
      const light = 0.03 + 0.5 * (x / width) + ((x - width / 3) * (y - height / 2) > 0 ? 0.2 : 0)
        + (Math.abs(x - 0.7 * width) < width / 10 && Math.abs(y - 0.3 * height) < height / 8 ? 2.5 : 0) + (random() - 0.5) * 0.05
      rgba[i] = Math.fround(light * 1.2 + (y / height) * 0.1)
      rgba[i + 1] = Math.fround(light)
      rgba[i + 2] = Math.fround(light * (0.5 + 0.5 * (y / height)) + (x === 9 && y === 4 ? -0.2 : 0))
      rgba[i + 3] = 1
    }
  return rgba
}
const detailLines = []
function sceneCase(name, request, { width = 120, height = 80, tolerance = 2e-5, unchanged = false } = {}) {
  const parsed = parseEngineRequest(request)
  const defaults = parseEngineRequest({})
  const blob = maskBlob(parsed, defaults)
  const values = (detailParameters(parsed, defaults, blob !== null) ?? DETAIL_FIELDS.map(() => 0)).map(Math.fround)
  const rgba = scene(width, height)
  const kept = parsed.masks.filter((m) => m.comps.length && localValues(m.adjustments).some((v) => v !== 0))
  const masks = blob && {
    fields: LOCAL_FIELDS,
    exposureGain: blob[11],
    values: kept.map((m) => localValues(m.adjustments).map(Math.fround)),
    weights: kept.map((m) => {
      const plane = new Float64Array(width * height)
      for (let y = 0; y < height; y++)
        for (let x = 0; x < width; x++) {
          const at = frameToPhoto({ crop: parsed.crop, photo: { width, height } }, pt((x + 0.5) / width, (y + 0.5) / height))
          plane[y * width + x] = Math.fround(maskWeight(m, { width, height }, at.x * width, at.y * height))
        }
      return plane
    }),
  }
  const expected = unchanged ? rgba : scenePass(rgba, width, height, 1, values, masks)
  writeFileSync(join(out, `${name}.values`), floats(values))
  writeFileSync(join(out, `${name}.in`), floats(rgba))
  writeFileSync(join(out, `${name}.expected`), floats(expected))
  if (blob) writeFileSync(join(out, `${name}.masks`), doubles(blob))
  detailLines.push(`${name} ${width} ${height} 1 ${tolerance}`)
}
const across = linear(pt(0.1, 0.5), pt(0.8, 0.5))
const round = radial(pt(0.45, 0.5), 0.35, 0.4, 20, 60)
const painted = brush([stroke([pt(0.1, 0.2), pt(0.5, 0.7), pt(0.9, 0.3)], { size: 25, feather: 50, flow: 80 })])
sceneCase('local-light', {
  light: { exposure: 0.5 },
  masks: [{ adjustments: { exposure: 1.2, contrast: 60, highlights: -70, shadows: 50, whites: 40, blacks: -50 }, comps: [across] }],
})
sceneCase('local-colour', {
  masks: [{ adjustments: { temp: 60, tint: -40, saturation: 50, hue: 40, colourHue: 200, colourSat: 70 }, comps: [round] }],
})
sceneCase('local-hue-wide', {
  masks: [{ adjustments: { hue: -170 }, comps: [across] }, { adjustments: { hue: 100, saturation: -100 }, comps: [round] }],
})
sceneCase('local-effects', {
  masks: [{ adjustments: { texture: 80, clarity: -70, dehaze: 60 }, comps: [painted] }],
}, { width: 300, height: 200 })
sceneCase('local-detail', {
  masks: [{ adjustments: { sharpness: 70, noise: 60 }, comps: [round] }, { adjustments: { sharpness: -90 }, comps: [across] }],
})
// A mask taking away what the global control gives: none of it left where its weight is 1.
sceneCase('local-against-global', {
  light: { clarity: 50, dehaze: -40 },
  noiseReduction: { luminance: 40 },
  sharpening: { amount: 80 },
  masks: [{ adjustments: { clarity: -50, dehaze: 40, noise: -40, sharpness: -80 }, comps: [round] }],
}, { width: 300, height: 200 })
sceneCase('local-overlapping', {
  masks: [{ adjustments: { exposure: 0.7, saturation: -30 }, comps: [across] }, { adjustments: { exposure: -1.1, temp: -50 }, comps: [painted, round] }],
})
sceneCase('local-every-kind-and-operation', {
  masks: [{
    adjustments: { exposure: 0.8, clarity: 40, hue: -30 },
    comps: [painted, { ...round, op: 'subtract' }, { ...across, op: 'intersect', invert: true }],
  }],
}, { width: 300, height: 200 })
// Properties: a mask that reaches no pixel, and one that applies only what no stage renders, change
// nothing, bit for bit.
sceneCase('property-local-unreached', {
  masks: [{ adjustments: { exposure: 2 }, comps: [radial(pt(3, 3), 0.1, 0.1, 0, 50)] }],
}, { unchanged: true, tolerance: 0 })
sceneCase('property-local-moire-defringe', {
  masks: [{ adjustments: { moire: 80, defringe: 50 }, comps: [round] }],
}, { unchanged: true, tolerance: 0 })
writeFileSync(join(out, 'detail.txt'), `${detailLines.join('\n')}\n`)
console.log(`${lines.length} weight cases and ${detailLines.length} scene pass cases with masks in ${out}`)
