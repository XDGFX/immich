// Immich fork: Display P3 pixels drawn where the browser has only sRGB canvases (Firefox) are
// converted, not read as sRGB (canvas-color.js p3ToSrgbPixels).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { P3_TO_SRGB, p3ToSrgbPixels } from '../../src/canvas-color.js'

test('the P3 to sRGB matrix keeps white and neutral greys', () => {
  for (const row of P3_TO_SRGB) assert.ok(Math.abs(row[0] + row[1] + row[2] - 1) < 1e-9)
  const grey = p3ToSrgbPixels(Uint8ClampedArray.from([0, 0, 0, 255, 128, 128, 128, 200, 255, 255, 255, 255]))
  assert.deepEqual([...grey], [0, 0, 0, 255, 128, 128, 128, 200, 255, 255, 255, 255])
})

test('sRGB red, written in Display P3, comes back as sRGB red; P3 green past sRGB is clipped', () => {
  // CSS Color 4: color(srgb 1 0 0) is color(display-p3 0.9175 0.2003 0.1386).
  const red = p3ToSrgbPixels(Uint8ClampedArray.from([Math.round(0.9175 * 255), Math.round(0.2003 * 255), Math.round(0.1386 * 255), 255]))
  assert.ok(red[0] >= 253 && red[1] <= 3 && red[2] <= 3, `${[...red]}`)
  const green = p3ToSrgbPixels(Uint8ClampedArray.from([0, 255, 0, 255]))
  assert.deepEqual([...green], [0, 255, 0, 255])
  // Not read as sRGB: a P3 orange differs from the same numbers taken as sRGB.
  const orange = p3ToSrgbPixels(Uint8ClampedArray.from([230, 120, 40, 255]))
  assert.ok(orange[0] > 230 && orange[2] < 40, `${[...orange]}`)
})
