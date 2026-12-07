import { INGEST_COLOR } from './engine-constants.js'

export const colorSpaceLabel = (space) =>
  space === 'display-p3' ? 'Display P3' : 'sRGB'
export function validateColorSpace(space) {
  if (space !== 'srgb' && space !== 'display-p3')
    throw new Error('Unsupported output color space.')
  return space
}
export const contextColorSpace = (context) =>
  context?.getContextAttributes?.().colorSpace || 'srgb'
// Browsers without ImageData.colorSpace (Firefox) read every canvas as sRGB.
export const imageDataColorSpace = (data) => data.colorSpace || 'srgb'
export const canvasColorSpace = (canvas) =>
  canvas ? contextColorSpace(canvas.getContext('2d')) : 'srgb'
let preferred
export function preferredCanvasColorSpace() {
  if (preferred) return preferred
  try {
    const canvases = []
    if (typeof document !== 'undefined')
      canvases.push(document.createElement('canvas'))
    if (typeof OffscreenCanvas !== 'undefined')
      canvases.push(new OffscreenCanvas(1, 1))
    preferred =
      canvases.length &&
      canvases.every(
        (canvas) =>
          contextColorSpace(
            canvas.getContext('2d', { colorSpace: 'display-p3' }),
          ) === 'display-p3',
      ) &&
      new ImageData(1, 1, { colorSpace: 'display-p3' }).colorSpace ===
        'display-p3'
        ? 'display-p3'
        : 'srgb'
  } catch {
    preferred = 'srgb'
  }
  return preferred
}
// Immich fork (Apache-2.0 §4(b) change notice): Display P3 asked of a browser without P3 canvases
// (Firefox) gets an sRGB one: drawing into it is colour-managed, and P3 pixels are converted
// (p3ToSrgbPixels) rather than read as sRGB.
// The test is a page canvas's, as these draw into: WebKit's OffscreenCanvas reports no colour space,
// so preferredCanvasColorSpace() says sRGB where page canvases show P3.
let pageCanvasP3
const pageCanvasesShowP3 = () => {
  if (pageCanvasP3 === undefined) {
    try {
      pageCanvasP3 =
        typeof document !== 'undefined' &&
        contextColorSpace(
          document.createElement('canvas').getContext('2d', { colorSpace: 'display-p3' }),
        ) === 'display-p3' &&
        new ImageData(1, 1, { colorSpace: 'display-p3' }).colorSpace === 'display-p3'
    } catch {
      pageCanvasP3 = false
    }
  }
  return pageCanvasP3
}
const withoutP3 = (colorSpace) => colorSpace === 'display-p3' && !pageCanvasesShowP3()
/** The colour space a page canvas shows: Display P3 where the browser has it, else sRGB (Firefox). */
export const pageCanvasColorSpace = () => (pageCanvasesShowP3() ? 'display-p3' : 'srgb')
export function colorContext(
  canvas,
  colorSpace = preferredCanvasColorSpace(),
  options = {},
) {
  validateColorSpace(colorSpace)
  if (withoutP3(colorSpace)) colorSpace = 'srgb'
  const context = canvas.getContext('2d', { ...options, colorSpace })
  if (!context || contextColorSpace(context) !== colorSpace)
    throw new Error(
      `This browser cannot create a ${colorSpaceLabel(colorSpace)} image canvas.`,
    )
  return context
}
export function pixelsCanvas(pixels, width, height, colorSpace = 'srgb') {
  const canvas = document.createElement('canvas')
  Object.assign(canvas, { width, height })
  if (withoutP3(colorSpace)) {
    colorContext(canvas, 'srgb').putImageData(new ImageData(p3ToSrgbPixels(pixels), width, height), 0, 0)
    return canvas
  }
  colorContext(canvas, colorSpace).putImageData(
    new ImageData(pixels, width, height, { colorSpace }),
    0,
    0,
  )
  return canvas
}
// Immich fork: linear Display P3 to linear sRGB, both D65: CSS Color 4's exact matrices (P3 to XYZ,
// XYZ to sRGB), multiplied once.
const P3_TO_XYZ = [
  [608311 / 1250200, 189793 / 714400, 198249 / 1000160],
  [35783 / 156275, 247089 / 357200, 198249 / 2500400],
  [0, 32229 / 714400, 5220557 / 5000800],
]
const XYZ_TO_SRGB = [
  [12831 / 3959, -329 / 214, -1974 / 3959],
  [-851781 / 878810, 1648619 / 878810, 36519 / 878810],
  [705 / 12673, -2585 / 12673, 705 / 667],
]
export const P3_TO_SRGB = XYZ_TO_SRGB.map((row) =>
  [0, 1, 2].map((j) => row.reduce((sum, value, k) => sum + value * P3_TO_XYZ[k][j], 0)),
)
let p3Decoded
const encodeSrgb = (v) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055)
/**
 * 8-bit Display P3 RGBA as 8-bit sRGB RGBA: each sample decoded (both use the sRGB curve), the colour
 * taken through P3_TO_SRGB, clipped to sRGB's gamut and encoded again; alpha kept.
 */
export function p3ToSrgbPixels(pixels) {
  p3Decoded ??= Float64Array.from({ length: 256 }, (_, v) => decode(v / 255))
  const out = new Uint8ClampedArray(pixels.length)
  const [[a, b, c], [d, e, f], [g, h, k]] = P3_TO_SRGB
  for (let i = 0; i < pixels.length; i += 4) {
    const r = p3Decoded[pixels[i]], gr = p3Decoded[pixels[i + 1]], bl = p3Decoded[pixels[i + 2]]
    const sr = a * r + b * gr + c * bl, sg = d * r + e * gr + f * bl, sb = g * r + h * gr + k * bl
    out[i] = Math.round(255 * encodeSrgb(Math.min(1, Math.max(0, sr))))
    out[i + 1] = Math.round(255 * encodeSrgb(Math.min(1, Math.max(0, sg))))
    out[i + 2] = Math.round(255 * encodeSrgb(Math.min(1, Math.max(0, sb))))
    out[i + 3] = pixels[i + 3]
  }
  return out
}
// Deep source canvases avoid quantizing a browser-decoded image during geometry.
// Delivery canvases remain explicitly 8-bit; TIFF samples never pass through Canvas.
let deepSource
export function sourceContext(
  canvas,
  colorSpace = preferredCanvasColorSpace(),
) {
  if (deepSource === undefined) {
    try {
      const probe =
        typeof OffscreenCanvas !== 'undefined'
          ? new OffscreenCanvas(1, 1)
          : document.createElement('canvas')
      const context = probe.getContext('2d', {
        colorSpace,
        colorType: 'float16',
        willReadFrequently: true,
      })
      deepSource =
        typeof Float16Array !== 'undefined' &&
        context.getContextAttributes?.().colorType === 'float16' &&
        context.getImageData(0, 0, 1, 1, { pixelFormat: 'rgba-float16' })
          .data instanceof Float16Array
    } catch {
      deepSource = false
    }
  }
  return colorContext(canvas, colorSpace, {
    willReadFrequently: true,
    ...(deepSource ? { colorType: 'float16' } : {}),
  })
}
export function sourcePixels(context, x, y, width, height) {
  const pixelFormat =
    context.getContextAttributes?.().colorType === 'float16'
      ? 'rgba-float16'
      : 'rgba-unorm8'
  return context.getImageData(x, y, width, height, {
    colorSpace: contextColorSpace(context),
    pixelFormat,
  })
}
const decode = (value) =>
  value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
// Canvas samples take at most 65536 values, so decode each once. Float64 tables
// give the same results as decoding every sample, and reading codes avoids
// indexing a Float16Array per sample.
let tables8, tables16
function sampleTables(pixels) {
  if (pixels instanceof Uint8ClampedArray || pixels instanceof Uint8Array) {
    tables8 ??= {
      decoded: Float64Array.from({ length: 256 }, (_, v) => decode(v / 255)),
      value: Float64Array.from({ length: 256 }, (_, v) => v / 255),
    }
    return { ...tables8, codes: pixels }
  }
  if (typeof Float16Array !== 'undefined' && pixels instanceof Float16Array) {
    if (!tables16) {
      const halves = new Float16Array(65536)
      new Uint16Array(halves.buffer).forEach((_, i, codes) => (codes[i] = i))
      const value = Float64Array.from(halves)
      tables16 = { decoded: value.map(decode), value }
    }
    const codes = new Uint16Array(pixels.buffer, pixels.byteOffset, pixels.length)
    return { ...tables16, codes }
  }
  return null
}
// Native ColorScience matrices, exported rather than maintained a second time.
// Canvas samples are unassociated; the engine composites source coverage over black.
export function decodeCanvasPixels(pixels, space) {
  validateColorSpace(space)
  const matrix =
    space === 'display-p3'
      ? INGEST_COLOR.linearDisplayP3ToRec2020
      : INGEST_COLOR.linearSRGBToRec2020
  const output = new Float32Array(pixels.length)
  const [m0, m1, m2, m3, m4, m5, m6, m7, m8] = matrix
  const tables = sampleTables(pixels)
  const { decoded, value } = tables ?? {}
  const codes = tables?.codes
  for (let i = 0; i < pixels.length; i += 4) {
    let a, r, g, b
    if (tables) {
      a = value[codes[i + 3]]
      r = decoded[codes[i]] * a
      g = decoded[codes[i + 1]] * a
      b = decoded[codes[i + 2]] * a
    } else {
      a = pixels[i + 3]
      r = decode(pixels[i]) * a
      g = decode(pixels[i + 1]) * a
      b = decode(pixels[i + 2]) * a
    }
    output[i] = m0 * r + m1 * g + m2 * b
    output[i + 1] = m3 * r + m4 * g + m5 * b
    output[i + 2] = m6 * r + m7 * g + m8 * b
    output[i + 3] = a
  }
  return output
}
