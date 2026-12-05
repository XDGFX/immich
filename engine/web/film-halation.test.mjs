// A film's halation in the Effects panel's numbers (film-halation.js), on configurations made here.
// Run: node --test engine/web/
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { filmHalation } from './film-halation.js'

const CONFIG = { HALATION: 0, HALATION_RADIUS: 3, HALATION_KERNEL: 6 }
const configuration = (shares, radii, kernel) => [...shares, ...radii, ...kernel]

test('one scale: amount is the red share, radius the triple box’s sigma on a 35 mm frame', () => {
  // r = 9: sigma² = 90; on a 900-pixel short edge that is 24000 × √90 / 900 µm.
  const halation = filmHalation(configuration([0.029, 0.001, 0], [9, 5, 16], [1, 0, 0]), CONFIG, 900)
  assert.equal(halation.amount, 2.9)
  assert.equal(halation.radius, Math.round((24000 * Math.sqrt(90)) / 900))
  assert.equal(halation.colour, 0)
})

test('scales mix by their weights; a black-and-white film’s equal returns are colour 1; none is amount 0', () => {
  const mixed = filmHalation(configuration([0.01, 0.01, 0.01], [5, 9, 16], [0.25, 0.75, 0]), CONFIG, 900)
  assert.equal(mixed.radius, Math.round((24000 * Math.sqrt(0.25 * 30 + 0.75 * 90)) / 900))
  assert.equal(mixed.colour, 1)
  assert.deepEqual(filmHalation(configuration([0, 0, 0], [5, 9, 16], [1, 0, 0]), CONFIG, 900), { amount: 0, radius: 150, colour: 0 })
})
