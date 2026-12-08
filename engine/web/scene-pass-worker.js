// Immich fork: runs the browser's geometry stage (Immich/Geometry.h) and scene pass (engine/web/wasm/detail_wasm.cpp, the Halide graph
// Immich/Detail.h compiled ahead of time) for scene-pass.js, one message at a time. Each message
// gets one reply: the answer, or { error }.
import { relatedAssetUrl } from '../fotufilm/web/src/runtime-assets.js'

let module = null

/** Copies floats into the module's heap, runs `use(pointer)`, frees them. */
function withFloats(values, use) {
  const at = module._malloc(Math.max(4, values.length * 4))
  if (!at) throw new Error('Not enough memory for the scene pass.')
  try {
    module.HEAPF32.set(values, at / 4)
    return use(at)
  } finally {
    module._free(at)
  }
}

self.onmessage = async ({ data }) => {
  try {
    if (!module) {
      const factory = (await import(/* @vite-ignore */ data.moduleURL)).default
      module = await factory({ locateFile: (name) => relatedAssetUrl(name, data.moduleURL) })
    }
    if (data.kind === 'plan') {
      // The masks (engine/request/masks.mjs) as doubles beside the values.
      const masks = data.masks ?? []
      const blob = module._malloc(Math.max(8, masks.length * 8))
      if (!blob) throw new Error('Not enough memory for the scene pass.')
      try {
        module.HEAPF64.set(masks, blob / 8)
        const reach = withFloats(data.values, (at) =>
          module._detail_plan(at, data.values.length, data.scale, data.width, data.height, blob, masks.length))
        self.postMessage({ reach, grids: module._detail_grids(), noise: module._detail_noise_reach() })
      } finally {
        module._free(blob)
      }
    } else if (data.kind === 'rows') {
      withFloats(data.pixels, (at) => module._detail_rows(at, data.top, data.rows))
      self.postMessage({})
    } else if (data.kind === 'finish') {
      module._detail_finish()
      self.postMessage({})
    } else if (data.kind === 'keep') {
      module._detail_keep(data.slot)
      self.postMessage({})
    } else if (data.kind === 'use') {
      self.postMessage({ used: module._detail_use(data.slot) === 1 })
    } else if (data.kind === 'drop') {
      module._detail_drop(data.slot)
      self.postMessage({})
    } else if (data.kind === 'run' || data.kind === 'denoise' || data.kind === 'run-from') {
      // The whole pass, its denoised scene alone, or the rest of it from `denoised` (detail_wasm.cpp).
      const { pixels, denoised, x, y, width, height } = data
      const pixelsOut = withFloats(pixels, (input) => {
        const output = module._malloc(pixels.length * 4)
        if (!output) throw new Error('Not enough memory for the scene pass.')
        try {
          const status =
            data.kind === 'run'
              ? module._detail_run(input, x, y, width, height, output)
              : data.kind === 'denoise'
                ? module._detail_denoise(input, x, y, width, height, output)
                : withFloats(denoised, (scene) => module._detail_run_from(input, scene, x, y, width, height, output))
          if (status !== 0) throw new Error(`The scene pass failed (${status}).`)
          return module.HEAPF32.slice(output / 4, output / 4 + pixels.length)
        } finally {
          module._free(output)
        }
      })
      self.postMessage({ pixels: pixelsOut }, [pixelsOut.buffer])
    } else if (data.kind === 'geometry') {
      // The frame's rectangle (ox, oy, ow, oh) from the photograph's (ix, iy, iw, ih): Immich/Geometry.h.
      const { pixels, ix, iy, iw, ih, ox, oy, ow, oh, values, table } = data
      const frame = withFloats(pixels, (input) =>
        withFloats(values, (at) =>
          withFloats(table.length ? table : [1, 1, 1, 1, 1, 1, 1, 1], (radii) => {
            const output = module._malloc(ow * oh * 16)
            if (!output) throw new Error('Not enough memory for the geometry stage.')
            try {
              const status = module._geometry_run(input, ix, iy, iw, ih, output, ox, oy, ow, oh, at, values.length, radii, table.length / 4)
              if (status !== 0) throw new Error(`The geometry stage failed (${status}).`)
              return module.HEAPF32.slice(output / 4, output / 4 + ow * oh * 4)
            } finally {
              module._free(output)
            }
          })))
      self.postMessage({ pixels: frame }, [frame.buffer])
    } else {
      throw new Error(`Unknown scene pass message ${data.kind}.`)
    }
  } catch (error) {
    self.postMessage({ error: error.message || String(error) })
  }
}
