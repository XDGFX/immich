// A second implementation of the geometry stage (Immich/Geometry.h), in double precision, from
// engine/request/README.md ("Version 4: geometry"): each output pixel taken back through the frame,
// the mirror and turns, the original's orientation and the lens model itself (not the stage's
// table), then sampled by Catmull-Rom with the photograph's edges held. cases.mjs checks the real
// stage against it.
import { frameToTurned } from '../../request/geometry.mjs'

/** A turned-photograph point back in the photograph, as a rotation about the centres. */
function unturn(turns, mirror, W, H, x, y) {
  const [tw, th] = turns % 2 ? [H, W] : [W, H]
  const mx = mirror ? tw - x : x
  const a = (-turns * Math.PI) / 2, dx = mx - tw / 2, dy = y - th / 2
  return [W / 2 + Math.round(Math.cos(a)) * dx - Math.round(Math.sin(a)) * dy, H / 2 + Math.round(Math.sin(a)) * dx + Math.round(Math.cos(a)) * dy]
}

/** The decoded original's centre in the photograph, for orientations 1, 3, 6 and 8, as a rotation. */
function orient(orientation, dw, dh, x, y) {
  const turns = { 1: 0, 6: 1, 3: 2, 8: 3 }[orientation]
  const a = (turns * Math.PI) / 2, dx = x - dw / 2, dy = y - dh / 2
  const [pw, ph] = turns % 2 ? [dh, dw] : [dw, dh]
  return [pw / 2 + Math.round(Math.cos(a)) * dx - Math.round(Math.sin(a)) * dy, ph / 2 + Math.round(Math.sin(a)) * dx + Math.round(Math.cos(a)) * dy]
}

const catmull = (t) => [(-(t ** 3) + 2 * t * t - t) / 2, (3 * t ** 3 - 5 * t * t + 2) / 2, (-3 * (t ** 3) + 4 * t * t + t) / 2, (t ** 3 - t * t) / 2]
const smoothstep = (t) => {
  const s = Math.min(1, Math.max(0, t))
  return s * s * (3 - 2 * s)
}

/**
 * The frame, `output` { width, height }, from `input` (RGBA, the photograph at `scale`, `W` × `H` at
 * full size), for a parsed `crop` and `lens`, a lens `model` (decoded original's pixels) and its
 * `orientation`. Returns RGBA.
 */
export function render({ input, W, H, scale, frame, output, crop, lens, model, orientation }) {
  const iw = Math.round(W * scale), ih = Math.round(H * scale)
  const out = new Float64Array(output.width * output.height * 4)
  const turns = crop.enabled ? crop.quarterTurns : 0, mirror = crop.enabled && crop.mirror
  const decoded = orientation === 6 || orientation === 8 ? [H, W] : [W, H]
  const centre = model ? orient(orientation, decoded[0], decoded[1], ...model.centre) : [0, 0]
  const d = lens.distortionScale / 100, ca = lens.chromaticAberrationScale / 100, vs = lens.vignettingScale / 100
  const reach = model ? Math.max(...[[0, 0], [model.width, 0], [0, model.height], [model.width, model.height]].map(([x, y]) => Math.hypot(x - model.centre[0], y - model.centre[1]))) : 1
  for (let y = 0; y < output.height; y++)
    for (let x = 0; x < output.width; x++) {
      const [px, py] = unturn(turns, mirror, W, H, ...frameToTurned(frame, (x + 0.5) / output.width, (y + 0.5) / output.height))
      const r = Math.hypot(px - centre[0], py - centre[1])
      let gain = 1
      const points = [0, 1, 2].map((c) => {
        if (!model) return [px, py]
        const own = (ch) => (r > 0 ? model.source(ch, r) / r : 1)
        const green = (model.distortion ? 1 + d * (own(1) - 1) : 1) * (1 - 0.1 * (lens.manualDistortion / 100) * (r / reach) ** 2)
        const ratio = model.chromaticAberration ? green * (1 + ca * (own(c) / own(1) - 1)) : green
        if (c === 1 && model.vignetting) gain = model.attenuation(r * own(1)) ** -vs
        return [centre[0] + (px - centre[0]) * ratio, centre[1] + (py - centre[1]) * ratio]
      })
      const pr = Math.hypot(px - W / 2, py - H / 2) / Math.hypot(W / 2, H / 2)
      const vignette = 1 + (lens.vignetteAmount / 100) * smoothstep((pr - (0.2 + 0.6 * (lens.vignetteMidpoint / 100))) * 2)
      for (let c = 0; c < 3; c++) {
        const sx = points[c][0] * scale - 0.5, sy = points[c][1] * scale - 0.5
        const fx = Math.floor(sx), fy = Math.floor(sy), wx = catmull(sx - fx), wy = catmull(sy - fy)
        let sum = 0
        for (let j = 0; j < 4; j++)
          for (let i = 0; i < 4; i++) {
            const cx = Math.min(Math.max(fx - 1 + i, 0), iw - 1), cy = Math.min(Math.max(fy - 1 + j, 0), ih - 1)
            sum += wx[i] * wy[j] * input[(cy * iw + cx) * 4 + c]
          }
        out[(y * output.width + x) * 4 + c] = sum * gain * vignette
      }
      out[(y * output.width + x) * 4 + 3] = 1
    }
  return out
}
