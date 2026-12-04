// The engine request at its seam: parsing (engine/request/schema.json) and what each host is handed.
// Run: node --test engine/request/
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { test } from 'node:test'
import { EngineRequestError, fotufilmRequest, parseEngineRequest } from './engine-request.mjs'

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
