// Inputs shared by the property checks (reference.test.mjs, and cases.mjs for the real stages).

/**
 * A path in small steps around the gamut cube's coloured edges, then into deep blues and a blue with
 * a negative channel: every hue at full chroma, and where turning a hue at kept luminance runs out
 * of gamut.
 */
export function gamutPath(steps = 4000) {
  const corners = [[1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 1, 1], [0, 0, 1], [1, 0, 1], [1, 0, 0], [0.02, 0.02, 1], [0, 0, 1], [-0.05, 0.1, 1]]
  return Array.from({ length: steps + 1 }, (_, i) => {
    const at = (i / steps) * (corners.length - 1), k = Math.min(Math.floor(at), corners.length - 2), t = at - k
    return corners[k].map((v, c) => v + t * (corners[k + 1][c] - v))
  })
}

export const srgbDecode = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
export const srgbEncode = (v) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055)
