// The engine request at its seam: parsing (engine/request/schema.json) and what each host is handed.
// Run: node --test engine/request/
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { test } from 'node:test'
import { DETAIL_FIELDS } from './immich-controls.mjs'
import { CAMERA_PROFILES, EngineRequestError, LensUnavailableError, REQUEST_VERSION, fotufilmRequest, parseEngineRequest } from './engine-request.mjs'

const example = (name) => JSON.parse(readFileSync(new URL(`examples/${name}.json`, import.meta.url)))

test('every example request parses', () => {
  for (const file of readdirSync(new URL('examples/', import.meta.url)))
    assert.doesNotThrow(() => parseEngineRequest(example(file.replace(/\.json$/, ''))), file)
})

test('an unknown field is refused, naming it', () => {
  assert.throws(
    () => parseEngineRequest({ light: { exposure: 1, contrats: 10 } }),
    (error) => error instanceof EngineRequestError && error.field === 'light.contrats',
  )
})

test('a field named after an Object built-in is refused like any unknown field', () => {
  for (const key of ['constructor', 'toString', 'valueOf', 'hasOwnProperty', '__proto__'])
    for (const [request, field] of [
      [JSON.parse(`{"${key}": 1}`), key],
      [JSON.parse(`{"light": {"${key}": 1}}`), `light.${key}`],
    ])
      assert.throws(
        () => parseEngineRequest(request),
        (error) => error instanceof EngineRequestError && error.field === field,
        field,
      )
})

test('a value out of range is refused, not clamped', () => {
  assert.throws(
    () => parseEngineRequest({ light: { contrast: 101 } }),
    (error) => error instanceof EngineRequestError && error.field === 'light.contrast',
  )
})

test('a process version the engine lacks is refused', () => {
  assert.throws(
    () => parseEngineRequest({ processVersion: 2 }),
    (error) => error instanceof EngineRequestError && error.field === 'processVersion',
  )
})

test('a group switched off renders as if it were left out', () => {
  const off = example('panels-off')
  const left = { ...off }
  for (const group of ['light', 'colour', 'grade', 'grain']) delete left[group]
  assert.deepEqual(fotufilmRequest(off, 'browser'), fotufilmRequest(left, 'browser'))
})

test('the browser gets the light and colour controls as Fotufilm params, ours as immich keys', () => {
  const { edit } = fotufilmRequest(example('light-and-colour'), 'browser')
  assert.equal(edit.stock, 'portra400')
  assert.equal(edit.params.ev, 0.4)
  assert.equal(edit.params.temperature, 5200)
  assert.equal(edit.params.tint, 12)
  assert.equal(edit.params.highlights, -0.5)
  assert.equal(edit.params.saturation, 0.9)
  assert.equal(edit.params.grain, 0.5)
  assert.equal(edit.params.gradeShadowsWarmth, -0.2)
  assert.equal(edit.params.gradeHighlightsWarmth, 0.3)
  assert.equal(edit.params.immichContrast, 35)
  assert.equal(edit.params.immichWhites, -20)
  assert.equal(edit.params.immichBlacks, 15)
})

test('Linux gets the browser’s white-balance gains in place of the temperature and tint', () => {
  const { edit } = fotufilmRequest(example('light-and-colour'), 'linux')
  assert.equal(edit.params.temperature, 6504)
  assert.equal(edit.params.tint, 0)
  // Fotufilm's own whiteBalanceGains(5200, 12), web/src/color-controls.js, worked once and kept.
  assert.deepEqual(
    [edit.params.immichWhiteBalanceR, edit.params.immichWhiteBalanceG, edit.params.immichWhiteBalanceB],
    [0.931054949760437, 1, 1.2817691564559937],
  )
})

test('Film off develops with no stock, whatever stock the film group names', () => {
  assert.equal(fotufilmRequest(example('film-off'), 'browser').edit.stock, null)
})

test('our grain and its seed reach both hosts with Film off', () => {
  for (const host of ['browser', 'linux']) {
    const { edit } = fotufilmRequest(example('grain-film-off'), host)
    assert.equal(edit.stock, null)
    assert.equal(edit.params.immichGrainAmount, 40)
    assert.equal(edit.params.immichGrainSize, 35)
    assert.equal(edit.params.immichGrainRoughness, 60)
    assert.equal(edit.params.immichGrainSeed, 7)
    assert.equal(edit.seed, 7)
  }
})

test('film strength and the Film-off exposure reach both hosts', () => {
  for (const host of ['browser', 'linux']) {
    const { edit } = fotufilmRequest({ film: { stock: 'portra400', strength: 70 }, light: { exposure: 0.5 } }, host)
    assert.equal(edit.params.immichStrength, 70)
    assert.equal(edit.params.immichPlainGain, Math.SQRT2)
  }
})

test('film strength renders as 100 with Film off or the Film panel switched off', () => {
  const { edit } = fotufilmRequest({ film: { enabled: false, stock: 'portra400', strength: 40 } }, 'browser')
  assert.equal(edit.params.immichStrength, 100)
})

test('halation goes to the browser as a film setting and to Linux as a profile control', () => {
  const request = { film: { stock: 'portra400', halation: 1.5 } }
  assert.equal(fotufilmRequest(request, 'browser').edit.profile.halation, 1.5)
  assert.equal(fotufilmRequest(request, 'linux').profileRequest.controls.halation, 1.5)
})

test('push, bleach, expiry and the grain’s character go to both hosts as film settings, at their own only when moved', () => {
  const request = {
    requestVersion: 6,
    film: { stock: 'portra400', push: 2, bleach: 0.5, expired: 5, grainModel: 'film', grainMottle: 'heavy', grainSize: 1.5, colourGrain: 0.4 },
  }
  const wanted = { push: 2, bleach: 0.5, expired: 5, grainModel: 'film', grainMottle: 'heavy', filmGrainSize: 1.5, filmColourGrain: 0.4 }
  assert.deepEqual(fotufilmRequest(request, 'browser').edit.profile, { ...fotufilmRequest({ film: { stock: 'portra400' } }, 'browser').edit.profile, ...wanted })
  assert.deepEqual(fotufilmRequest(request, 'linux').profileRequest.controls, wanted)
  // At the stock's own, nothing is asked for.
  assert.deepEqual(fotufilmRequest({ requestVersion: 6, film: { stock: 'portra400' } }, 'linux').profileRequest.controls, {})
  // The grain model's size and colour mean nothing with the standard grain.
  assert.deepEqual(
    fotufilmRequest({ requestVersion: 6, film: { stock: 'portra400', grainSize: 2, colourGrain: 0 } }, 'linux').profileRequest.controls,
    {},
  )
  // With Film off, no film setting at all.
  assert.deepEqual(fotufilmRequest({ requestVersion: 6, film: { enabled: false, stock: 'portra400', push: 1 } }, 'linux').profileRequest.controls, {})
})

test('the print paper is the output medium on both hosts, and the film’s own is none', () => {
  const papered = { requestVersion: 6, film: { stock: 'portra400', medium: 'endura-premier' } }
  assert.equal(fotufilmRequest(papered, 'browser').edit.medium, 'endura-premier')
  assert.equal(fotufilmRequest(papered, 'linux').profileRequest.medium, 'endura-premier')
  assert.equal(fotufilmRequest({ requestVersion: 6, film: { stock: 'portra400' } }, 'linux').profileRequest.medium, null)
  assert.equal(fotufilmRequest({ requestVersion: 6, film: { enabled: false, stock: 'portra400', medium: 'screen' } }, 'browser').edit.medium, null)
  assert.throws(() => parseEngineRequest({ requestVersion: 5, film: { medium: 'screen' } }), /film\.medium.*needs requestVersion 6/)
  assert.throws(() => parseEngineRequest({ requestVersion: 6, film: { medium: '../x' } }), /film\.medium/)
})

test('a film setting is refused in a request older than version 6, and push is within two stops', () => {
  assert.throws(() => parseEngineRequest({ requestVersion: 5, film: { push: 1 } }), /film\.push.*needs requestVersion 6/)
  assert.throws(() => parseEngineRequest({ requestVersion: 6, film: { push: 3 } }), /film\.push/)
})

test('halation at the stock’s own look asks for no film setting, so the sealed pack renders', () => {
  assert.deepEqual(fotufilmRequest({ film: { stock: 'portra400' } }, 'browser').edit.profile, {})
  assert.deepEqual(fotufilmRequest({ film: { stock: 'portra400' } }, 'linux').profileRequest.controls, {})
})

test('a camera profile is one of the two names, version 2 only; absent is Camera default', () => {
  assert.equal(parseEngineRequest({}).cameraProfile, undefined)
  assert.equal(parseEngineRequest({}).requestVersion, REQUEST_VERSION)
  for (const name of CAMERA_PROFILES) assert.equal(parseEngineRequest({ cameraProfile: name }).cameraProfile, name)
  assert.deepEqual(CAMERA_PROFILES, ['Adobe Standard', 'Adobe Color'])
  for (const refused of [{ cameraProfile: 'Adobe Vivid' }, { cameraProfile: null }, { requestVersion: 1, cameraProfile: 'Adobe Standard' }])
    assert.throws(
      () => parseEngineRequest(refused),
      (error) => error instanceof EngineRequestError && error.field === 'cameraProfile',
      JSON.stringify(refused),
    )
  // A version-1 request without one still parses, and means what it meant.
  assert.deepEqual(fotufilmRequest({ requestVersion: 1, light: { exposure: 1 } }, 'browser'), fotufilmRequest({ light: { exposure: 1 } }, 'browser'))
})

const VERSION_3 = {
  light: { texture: 10 }, curve: {}, hsl: {}, blackAndWhite: {}, splitToning: {}, calibration: {}, vignette: {},
  sharpening: {}, noiseReduction: {}, effects: {},
}

test('a version-1 or version-2 request carrying a version-3 field is refused, naming it', () => {
  for (const requestVersion of [1, 2])
    for (const [group, value] of Object.entries(VERSION_3)) {
      // (version 4's fields are refused below)
      const field = group === 'light' ? 'light.texture' : group
      assert.throws(
        () => parseEngineRequest({ requestVersion, [group]: value }),
        (error) => error instanceof EngineRequestError && error.field === field && /requestVersion 3/.test(error.message),
        `${requestVersion} ${field}`,
      )
    }
})

test('every version-3 field at its default asks our stages for nothing, as if left out', () => {
  const defaults = structuredClone(parseEngineRequest({}))
  for (const host of ['browser', 'linux']) {
    const { edit } = fotufilmRequest(defaults, host)
    assert.ok(edit.immich.slots.every((v) => v === 0))
    assert.equal(edit.immich.detail, null)
    assert.deepEqual(fotufilmRequest(defaults, host), fotufilmRequest({}, host))
  }
})

test('a version-3 group switched off renders as if it were left out', () => {
  const request = example('develop-controls')
  const off = structuredClone(request), left = structuredClone(request)
  for (const group of ['curve', 'hsl', 'splitToning', 'calibration', 'vignette', 'sharpening', 'noiseReduction', 'effects']) {
    off[group].enabled = false
    delete left[group]
  }
  off.light.enabled = false
  delete left.light
  assert.deepEqual(fotufilmRequest(off, 'browser'), fotufilmRequest(left, 'browser'))
})

// Version 3's numeric fields and their ranges, as request/README.md's table gives them.
const BAND_NAMES = ['red', 'orange', 'yellow', 'green', 'aqua', 'blue', 'purple', 'magenta']
const VERSION_3_RANGES = [
  ...['texture', 'clarity', 'dehaze'].map((name) => [`light.${name}`, -100, 100]),
  ...['shadows', 'darks', 'lights', 'highlights'].map((name) => [`curve.parametric.${name}`, -100, 100]),
  ['curve.parametric.shadowSplit', 0, 100], ['curve.parametric.highlightSplit', 0, 100],
  ...['hue', 'saturation', 'luminance'].flatMap((kind) => BAND_NAMES.map((band) => [`hsl.${kind}.${band}`, -100, 100])),
  ...BAND_NAMES.map((band) => [`blackAndWhite.${band}`, -100, 100]),
  ['splitToning.shadowHue', 0, 360], ['splitToning.highlightHue', 0, 360],
  ['splitToning.shadowSaturation', 0, 100], ['splitToning.highlightSaturation', 0, 100], ['splitToning.balance', -100, 100],
  ...['red', 'green', 'blue'].flatMap((primary) => [[`calibration.${primary}Hue`, -100, 100], [`calibration.${primary}Saturation`, -100, 100]]),
  ['calibration.shadowTint', -100, 100],
  ['vignette.amount', -100, 100], ['vignette.midpoint', 0, 100], ['vignette.roundness', -100, 100],
  ['vignette.feather', 0, 100], ['vignette.highlights', 0, 100],
  ['sharpening.amount', 0, 150], ['sharpening.radius', 0.5, 3], ['sharpening.detail', 0, 100], ['sharpening.masking', 0, 100],
  ...['luminance', 'luminanceDetail', 'luminanceContrast', 'colour', 'colourDetail', 'colourSmoothness'].map((name) => [`noiseReduction.${name}`, 0, 100]),
  ['effects.halation.amount', 0, 100], ['effects.halation.radius', 0, 1000], ['effects.halation.colour', 0, 1],
]

test('each version-3 number is taken at its ends and refused just past them, naming it', () => {
  const at = (field, value) => field.split('.').reduceRight((inner, key) => ({ [key]: inner }), value)
  for (const [field, low, high] of VERSION_3_RANGES) {
    // The parametric splits' ends are where the other splits' defaults let them reach.
    const ends = field.endsWith('Split') ? [field.includes('shadow') ? 0 : 100] : [low, high]
    for (const value of ends) assert.doesNotThrow(() => parseEngineRequest(at(field, value)), `${field} ${value}`)
    const outside = field.endsWith('Split') ? [field.includes('shadow') ? -0.01 : 100.01] : [low - 0.01, high + 0.01]
    for (const value of [...outside, Number.NaN, Number.POSITIVE_INFINITY])
      assert.throws(
        () => parseEngineRequest(at(field, value)),
        (error) => error instanceof EngineRequestError && error.field === field,
        `${field} ${value}`,
      )
  }
  assert.equal(VERSION_3_RANGES.length, 3 + 4 + 2 + 24 + 8 + 5 + 7 + 5 + 4 + 6 + 3)
})

test('a point curve’s x must rise, and the parametric splits must too', () => {
  for (const [request, field] of [
    [{ curve: { point: { red: [[0, 0], [0, 10], [255, 255]] } } }, 'curve.point.red.1'],
    [{ curve: { point: { rgb: [[0, 0]] } } }, 'curve.point.rgb'],
    [{ curve: { point: { rgb: [[0, 0], [256, 255]] } } }, 'curve.point.rgb.1.0'],
    [{ curve: { parametric: { shadowSplit: 50 } } }, 'curve.parametric.midtoneSplit'],
    [{ curve: { parametric: { highlightSplit: 40 } } }, 'curve.parametric.highlightSplit'],
  ])
    assert.throws(
      () => parseEngineRequest(request),
      (error) => error instanceof EngineRequestError && error.field === field,
      field,
    )
})

test('the scene pass runs only for a control that does something', () => {
  // The radius, detail and masking shape sharpening, but sharpen nothing at amount 0.
  assert.equal(fotufilmRequest({ sharpening: { radius: 2, detail: 80, masking: 40 } }, 'linux').edit.immich.detail, null)
  const field = (request, name) => fotufilmRequest(request, 'linux').edit.immich.detail[DETAIL_FIELDS.indexOf(name)]
  assert.equal(field({ sharpening: { amount: 40 } }, 'sharpenAmount'), 0.4)
  assert.equal(field({ light: { dehaze: -20 } }, 'dehaze'), -0.2)
  assert.equal(field({ effects: { halation: { amount: 5 } } }, 'halationRadius'), 150)
  assert.equal(fotufilmRequest({ light: { dehaze: -20 } }, 'browser').edit.immich.detail.length, DETAIL_FIELDS.length)
})

test('a parsed request of any version parses again, as immich-render parses then translates it', () => {
  for (const requestVersion of [1, 2, 3]) {
    const request = { requestVersion, light: { exposure: 0.5 } }
    const parsed = parseEngineRequest(request)
    assert.equal(parsed.requestVersion, REQUEST_VERSION)
    assert.deepEqual(parseEngineRequest(parsed), parsed)
    assert.deepEqual(fotufilmRequest(parsed, 'linux'), fotufilmRequest(request, 'linux'))
  }
})

test('crop and lens are version 4: an older request carrying either is refused, naming it', () => {
  for (const requestVersion of [1, 2, 3])
    for (const field of ['crop', 'lens'])
      assert.throws(
        () => parseEngineRequest({ requestVersion, [field]: {} }),
        (error) => error instanceof EngineRequestError && error.field === field && /requestVersion 4/.test(error.message),
      )
})

test('crop and lens at their defaults: the whole photograph, no correction', () => {
  const { crop, lens } = parseEngineRequest({})
  assert.deepEqual(crop, { enabled: true, quarterTurns: 0, mirror: false, angle: 0, left: 0, top: 0, right: 1, bottom: 1 })
  assert.equal(lens.builtIn, false)
  assert.equal(lens.profile, null)
  assert.deepEqual([lens.distortionScale, lens.vignettingScale, lens.chromaticAberrationScale], [100, 100, 100])
})

test('a crop’s corners must differ; a lens profile must say which lens it is', () => {
  for (const [request, field] of [
    [{ crop: { left: 0.6, right: 0.6, top: 0.3, bottom: 0.3 } }, 'crop.right'],
    [{ crop: { quarterTurns: 4 } }, 'crop.quarterTurns'],
    [{ crop: { angle: 46 } }, 'crop.angle'],
    [{ lens: { profile: {} } }, 'lens.profile.source'],
    [{ lens: { profile: { source: 'adobe' } } }, 'lens.profile'],
    [{ lens: { profile: { source: 'lensfun', maker: 'Nikon' } } }, 'lens.profile'],
    [{ lens: { profile: { source: 'adobe', file: 'a.lcp', model: 'x' } } }, 'lens.profile.model'],
    [{ lens: { profile: { source: 'lensfun', maker: 'a', model: 'b', digest: '0'.repeat(32) } } }, 'lens.profile.digest'],
    [{ lens: { profile: { source: 'adobe', file: '../a.lcp' } } }, 'lens.profile.file'],
    [{ lens: { builtIn: true, profile: { source: 'adobe', file: 'a.lcp' } } }, 'lens.builtIn'],
  ])
    assert.throws(
      () => parseEngineRequest(request),
      (error) => error instanceof EngineRequestError && error.field === field,
      JSON.stringify(request),
    )
  // A profile kept but switched off leaves built-in correction on, as Lightroom does.
  assert.doesNotThrow(() => parseEngineRequest({ lens: { enabled: false, builtIn: true, profile: { source: 'adobe', file: 'a.lcp' } } }))
})

test('geometry needs the photograph from the host; lens data it lacks is refused, never replaced', () => {
  const photograph = { width: 600, height: 400 }
  for (const [request, field] of [[{ crop: { quarterTurns: 1 } }, 'crop'], [{ lens: { vignetteAmount: 10 } }, 'lens']])
    assert.throws(
      () => fotufilmRequest(request, 'linux'),
      (error) => error instanceof EngineRequestError && error.field === field,
      JSON.stringify(request),
    )
  for (const request of [
    { lens: { builtIn: true } },
    { lens: { profile: { source: 'adobe', file: 'a.lcp' } } },
    { lens: { profile: { source: 'lensfun', maker: 'a', model: 'b' } } },
  ])
    assert.throws(() => fotufilmRequest(request, 'linux', { photograph, lensData: { builtIn: null } }), LensUnavailableError, JSON.stringify(request))
  // A crop renders at the frame's size; a render's long edge scales the frame, never the other way.
  const { geometry } = fotufilmRequest({ crop: { left: 0.25, right: 0.75 } }, 'linux', { photograph }).edit.immich
  assert.deepEqual([geometry.width, geometry.height, geometry.inputScale], [300, 400, 1])
  const small = fotufilmRequest({ crop: { left: 0.25, right: 0.75 } }, 'browser', { photograph, maxEdge: 200 }).edit.immich.geometry
  assert.deepEqual([small.width, small.height, small.inputScale], [150, 200, 0.5])
  // Changing no pixel needs nothing from the host: a crop switched off, a profile kept but off.
  for (const request of [
    { crop: { enabled: false, left: 0.2 } },
    { lens: { enabled: false, profile: { source: 'adobe', file: 'a.lcp' }, distortionScale: 50 } },
  ])
    assert.deepEqual(fotufilmRequest(request, 'linux'), fotufilmRequest({}, 'linux'), JSON.stringify(request))
  assert.equal(fotufilmRequest({}, 'linux').edit.immich.geometry, null)
})

const refusedAt = (request, field) =>
  assert.throws(
    () => parseEngineRequest(request),
    (error) => error instanceof EngineRequestError && error.field === field,
    `${JSON.stringify(request).slice(0, 120)} should be refused at ${field}`,
  )

test('masks are version 5: absent by default, refused in an older request', () => {
  assert.deepEqual(parseEngineRequest({}).masks, [])
  refusedAt({ requestVersion: 4, masks: [] }, 'masks')
  // What the app's toEngineMasks sends parses as it is, every default filled in.
  const parsed = parseEngineRequest(example('masks'))
  assert.equal(parsed.masks.length, 2)
  assert.equal(parsed.masks[0].adjustments.exposure, 0.6)
  assert.equal(parsed.masks[0].adjustments.moire, 0)
  const minimal = parseEngineRequest({ masks: [{ comps: [{ kind: 'radial', c: { x: 0.5, y: 0.5 }, rx: 0.2, ry: 0.2 }] }] })
  assert.deepEqual(minimal.masks[0].comps[0], { kind: 'radial', op: 'add', invert: false, c: { x: 0.5, y: 0.5 }, rx: 0.2, ry: 0.2, angle: 0, feather: 50 })
  const stroke = parseEngineRequest({ masks: [{ comps: [{ kind: 'brush', strokes: [{ pts: [{ x: 0, y: 0 }] }] }] }] }).masks[0].comps[0].strokes[0]
  assert.deepEqual(stroke, { size: 20, feather: 60, flow: 100, density: 100, erase: false, pts: [{ x: 0, y: 0 }] })
})

test('a mask component must say its kind and carry its geometry', () => {
  refusedAt({ masks: [{ comps: [{ kind: 'range' }] }] }, 'masks.0.comps.0.kind')
  refusedAt({ masks: [{ comps: [{}] }] }, 'masks.0.comps.0.kind')
  refusedAt({ masks: [{ comps: [{ kind: 'linear', a: { x: 0, y: 0 } }] }] }, 'masks.0.comps.0.b')
  refusedAt({ masks: [{ comps: [{ kind: 'radial', c: { x: 0, y: 0 }, rx: 0.1 }] }] }, 'masks.0.comps.0.ry')
  refusedAt({ masks: [{ comps: [{ kind: 'brush' }] }] }, 'masks.0.comps.0.strokes')
  refusedAt({ masks: [{ comps: [{ kind: 'brush', strokes: [{}] }] }] }, 'masks.0.comps.0.strokes.0.pts')
  refusedAt({ masks: [{ comps: [{ kind: 'linear', a: { x: 0 }, b: { x: 0, y: 0 } }] }] }, 'masks.0.comps.0.a.y')
  // A field of another kind is not this kind's.
  refusedAt({ masks: [{ comps: [{ kind: 'linear', a: { x: 0, y: 0 }, b: { x: 1, y: 0 }, feather: 10 }] }] }, 'masks.0.comps.0.feather')
  refusedAt({ masks: [{ comps: [], adjustments: { vibrance: 10 } }] }, 'masks.0.adjustments.vibrance')
  refusedAt({ masks: [{ comps: [{ kind: 'linear', op: 'xor', a: { x: 0, y: 0 }, b: { x: 1, y: 0 } }] }] }, 'masks.0.comps.0.op')
})

test('every mask count and size is bounded', () => {
  const pt = { x: 0.5, y: 0.5 }
  const radial = { kind: 'radial', c: pt, rx: 0.1, ry: 0.1 }
  const brush = (strokes) => ({ kind: 'brush', strokes })
  refusedAt({ masks: Array.from({ length: 33 }, () => ({ comps: [] })) }, 'masks')
  assert.doesNotThrow(() => parseEngineRequest({ masks: Array.from({ length: 32 }, () => ({ comps: [] })) }))
  refusedAt({ masks: [{ comps: Array.from({ length: 33 }, () => radial) }] }, 'masks.0.comps')
  refusedAt({ masks: [{ comps: [brush(Array.from({ length: 1001 }, () => ({ pts: [pt] })))] }] }, 'masks.0.comps.0.strokes')
  refusedAt({ masks: [{ comps: [brush([{ pts: Array.from({ length: 10001 }, () => pt) }])] }] }, 'masks.0.comps.0.strokes.0.pts')
  // In all: 21 strokes of 10000 points, or 5001 strokes, across masks and components.
  refusedAt({ masks: [{ comps: [brush(Array.from({ length: 21 }, () => ({ pts: Array.from({ length: 10000 }, () => pt) })))] }] }, 'masks')
  refusedAt({ masks: Array.from({ length: 6 }, () => ({ comps: [brush(Array.from({ length: 1000 }, () => ({ pts: [pt] })))] })) }, 'masks')
  // Sizes and positions.
  for (const [comp, field] of [
    [brush([{ size: 401, pts: [pt] }]), 'masks.0.comps.0.strokes.0.size'],
    [brush([{ flow: 101, pts: [pt] }]), 'masks.0.comps.0.strokes.0.flow'],
    [brush([{ pts: [{ x: 11.5, y: 0 }] }]), 'masks.0.comps.0.strokes.0.pts.0.x'],
    [{ ...radial, rx: 10.5 }, 'masks.0.comps.0.rx'],
    [{ ...radial, angle: 400 }, 'masks.0.comps.0.angle'],
    [{ ...radial, feather: -1 }, 'masks.0.comps.0.feather'],
  ])
    refusedAt({ masks: [{ comps: [comp] }] }, field)
  refusedAt({ masks: [{ comps: [], adjustments: { exposure: 4.5 } }] }, 'masks.0.adjustments.exposure')
  refusedAt({ masks: [{ comps: [], adjustments: { hue: -181 } }] }, 'masks.0.adjustments.hue')
})
