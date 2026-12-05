#!/usr/bin/env node
// Our stages checked against a second implementation (reference.mjs) on synthetic inputs. Writes
// the cases engine/test/host/stages_test.cpp and detail_test.cpp run against the real code
// (engine/scripts/test-stages.sh builds and runs both, and the mutations).
//
//   node engine/test/stages/cases.mjs OUT_DIRECTORY
//
// Kernel stages (Immich/Stages.h): one line of kernel.txt per case, `NAME STAGE TOLERANCE`, with
// NAME.slots (the IMMICH block, 846 floats, from a real request through immich-controls.mjs),
// NAME.in (r, g, b, x, y per sample) and NAME.expected (r, g, b). STAGE is `calibration` or
// `finish`. Tolerance 0 means bit for bit: every stage at its default.
//
// Scene pass (Immich/Detail.h): one line of detail.txt per case, `NAME WIDTH HEIGHT SCALE TOLERANCE`,
// with NAME.values (16 floats, DETAIL order), NAME.in (RGBA) and NAME.expected (RGBA).
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseEngineRequest } from '../../request/engine-request.mjs'
import { DETAIL_FIELDS, SLOTS, detailParameters, kernelSlots } from '../../request/immich-controls.mjs'
import { calibrate, finish, scenePass } from './reference.mjs'

const out = resolve(process.argv[2] ?? join(fileURLToPath(new URL('../..', import.meta.url)), 'build', 'stages-cases'))
rmSync(out, { recursive: true, force: true })
mkdirSync(out, { recursive: true })
const floats = (values) => Buffer.from(Float32Array.from(values).buffer)
const f = Math.fround

let seed = 20261206
const random = () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 2 ** 32

// Kernel stages. Colours: greys, primaries and secondaries, each band's centre, out-of-range and
// negative values, and a seeded spread; each at a seeded place in a 640 × 400 frame.
const FRAME = { width: 640, height: 400 }
const EXPOSURE_GAIN = 1.5
const colours = [
  [0, 0, 0], [0.18, 0.18, 0.18], [1, 1, 1], [0.02, 0.02, 0.02], [1, 0, 0], [0, 1, 0], [0, 0, 1], [1, 1, 0],
  [0, 1, 1], [1, 0, 1], [0.8, 0.4, 0.05], [0.9, 0.85, 0.1], [0.1, 0.6, 0.6], [0.4, 0.1, 0.7], [1.4, 0.9, 0.5],
  [-0.02, 0.3, 0.5], [0.005, 0.004, 0.006], [0.3, 0.25, 0.2],
  ...Array.from({ length: 300 }, () => [random() * 1.1, random() * 1.1, random() * 1.1]),
].map((rgb) => rgb.map(f))
const places = colours.map(() => [Math.floor(random() * FRAME.width), Math.floor(random() * FRAME.height)])
// Where the stage's buffer sits in the frame (slots 0 and 1), as a tile's would.
const ORIGIN = [37, 11]

const kernelLines = []
function kernel(name, stage, request, tolerance = 5e-6) {
  const parsed = parseEngineRequest(request)
  const slots = new Array(SLOTS.count).fill(0)
  slots[0] = ORIGIN[0]
  slots[1] = ORIGIN[1]
  kernelSlots(parsed, parseEngineRequest({})).forEach((v, i) => (slots[14 + i] = f(v)))
  const expected = colours.map((rgb, i) =>
    stage === 'calibration' ? calibrate(slots, rgb, EXPOSURE_GAIN) : finish(slots, rgb, places[i][0], places[i][1], FRAME.width, FRAME.height))
  writeFileSync(join(out, `${name}.slots`), floats(slots))
  writeFileSync(join(out, `${name}.in`), floats(colours.flatMap((rgb, i) => [...rgb, ...places[i]])))
  writeFileSync(join(out, `${name}.expected`), floats(expected.flat()))
  kernelLines.push(`${name} ${stage} ${tolerance}`)
}

kernel('default-finish', 'finish', {}, 0)
kernel('default-calibration', 'calibration', {}, 0)
kernel('curve-points', 'finish', { curve: { point: { rgb: [[0, 12], [60, 40], [128, 150], [200, 220], [255, 250]], red: [[0, 0], [128, 110], [255, 255]], blue: [[20, 0], [255, 230]] } } })
kernel('curve-parametric', 'finish', { curve: { parametric: { shadows: 70, darks: -40, lights: 30, highlights: -80, shadowSplit: 15, midtoneSplit: 40, highlightSplit: 85 } } })
kernel('hsl', 'finish', {
  hsl: { hue: { red: 60, orange: -40, yellow: 25, green: -90, aqua: 50, blue: 100, purple: -70, magenta: 30 },
         saturation: { red: -50, orange: 40, green: 80, blue: -100, magenta: 60 },
         luminance: { red: 30, yellow: -60, aqua: 90, blue: -80, purple: 40 } },
})
kernel('black-and-white', 'finish', { blackAndWhite: { enabled: true, red: 80, orange: -30, yellow: 40, green: -70, aqua: 20, blue: -90, purple: 60, magenta: -40 } })
kernel('split-toning', 'finish', { splitToning: { shadowHue: 215, shadowSaturation: 70, highlightHue: 38, highlightSaturation: 55, balance: -35 } })
kernel('calibration', 'calibration', { calibration: { shadowTint: 60, redHue: 70, redSaturation: -40, greenHue: -50, greenSaturation: 60, blueHue: 30, blueSaturation: -80 } })
for (const [style, roundness] of [['highlight-priority', 40], ['colour-priority', -60], ['paint-overlay', 0]])
  for (const amount of [-70, 55])
    kernel(`vignette-${style}-${amount}`, 'finish', { vignette: { amount, midpoint: 35, roundness, feather: 70, highlights: 60, style } })
kernel('every-finish', 'finish', {
  curve: { parametric: { shadows: 30, highlights: -20 }, point: { green: [[0, 0], [128, 140], [255, 255]] } },
  hsl: { hue: { blue: 40 }, saturation: { orange: 30 }, luminance: { green: -40 } },
  splitToning: { shadowHue: 200, shadowSaturation: 30, highlightHue: 50, highlightSaturation: 20 },
  vignette: { amount: -40 },
})
writeFileSync(join(out, 'kernel.txt'), kernelLines.join('\n') + '\n')
writeFileSync(join(out, 'frame.txt'), `${FRAME.width} ${FRAME.height} ${EXPOSURE_GAIN}\n`)

// Scene pass. A synthetic frame: smooth light with a darker hazy band, edges, a bright window,
// seeded noise in every channel (and colour noise), and a little negative light.
function frame(width, height) {
  const rgba = new Float32Array(width * height * 4)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = 4 * (y * width + x)
      const base = 0.05 + 0.4 * (x / width) + (y > height / 2 ? 0.1 : 0)
      const edge = (x - width / 3) * (y - height / 3) > 0 ? 0.15 : 0
      const window = Math.abs(x - 0.7 * width) < width / 12 && Math.abs(y - 0.3 * height) < height / 10 ? 3 : 0
      const haze = 0.08 * Math.exp(-(((y - height / 4) / (height / 6)) ** 2))
      const grain = (random() - 0.5) * 0.04
      const tint = [(random() - 0.5) * 0.03, (random() - 0.5) * 0.03, (random() - 0.5) * 0.03]
      const light = base + edge + window + haze + grain
      rgba[i] = f(light * 1.1 + tint[0] + haze)
      rgba[i + 1] = f(light + tint[1] + haze)
      rgba[i + 2] = f(light * 0.8 + tint[2] + haze + (x === 5 && y === 7 ? -0.3 : 0))
      rgba[i + 3] = 1
    }
  return rgba
}

const detailLines = []
function detail(name, request, { width = 120, height = 80, scale = 1, tolerance = 2e-5 } = {}) {
  const parsed = parseEngineRequest(request)
  const asked = detailParameters(parsed, parseEngineRequest({}))
  const values = (asked ?? DETAIL_FIELDS.map(() => 0)).map(f)
  const rgba = frame(width, height)
  const expected = asked ? scenePass(rgba, width, height, scale, values) : rgba
  writeFileSync(join(out, `${name}.values`), floats(values))
  writeFileSync(join(out, `${name}.in`), floats(rgba))
  writeFileSync(join(out, `${name}.expected`), floats(expected))
  detailLines.push(`${name} ${width} ${height} ${scale} ${tolerance}`)
}

detail('pass-default', {}, { tolerance: 0 })
detail('noise-colour', { noiseReduction: { colour: 80, colourDetail: 30, colourSmoothness: 70 } })
detail('noise-luminance', { noiseReduction: { luminance: 70, luminanceDetail: 30, luminanceContrast: 40 } })
detail('texture', { light: { texture: 80 } }, { scale: 0.8 })
detail('texture-negative', { light: { texture: -60 } })
detail('clarity', { light: { clarity: 90 } }, { width: 400, height: 260 })
detail('clarity-negative', { light: { clarity: -70 } }, { width: 300, height: 200 })
detail('dehaze', { light: { dehaze: 70 } }, { width: 400, height: 260 })
detail('dehaze-negative', { light: { dehaze: -60 } }, { width: 300, height: 200 })
detail('sharpen', { sharpening: { amount: 120, radius: 1.4, detail: 60 } })
detail('sharpen-masked', { sharpening: { amount: 100, radius: 2.2, detail: 10, masking: 50 } }, { scale: 0.7 })
detail('halation', { effects: { halation: { amount: 40, radius: 600, colour: 0.3 } } }, { width: 400, height: 260 })
detail('every-stage', {
  light: { texture: 30, clarity: 40, dehaze: 25 },
  sharpening: { amount: 60, radius: 1, detail: 25, masking: 20 },
  noiseReduction: { luminance: 30, colour: 40 },
  effects: { halation: { amount: 15, radius: 300, colour: 0.5 } },
}, { width: 300, height: 200, scale: 0.9 })
writeFileSync(join(out, 'detail.txt'), detailLines.join('\n') + '\n')
console.log(`${kernelLines.length} kernel cases and ${detailLines.length} scene pass cases in ${out}`)
