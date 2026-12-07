// Emscripten glue and WASM must come from the same export. Relative URLs otherwise
// discard the module's query string and can reuse an older cached binary.
export function runtimeAssetUrl(name, base, location, revision) {
  const url = new URL(base + name, location)
  if (revision) url.searchParams.set('v', revision)
  return url.href
}

export function relatedAssetUrl(name, parent) {
  const url = new URL(name, parent)
  const revision = new URL(parent).searchParams.get('v')
  if (revision) url.searchParams.set('v', revision)
  return url.href
}

export function supportsWebgpuRuntime(gpu, wasm) {
  return !webgpuRuntimeShortfall(gpu, wasm)
}

/** What this context lacks to run the WebGPU module, in words, or null when it lacks nothing. */
export function webgpuRuntimeShortfall(gpu, wasm) {
  if (!gpu) return 'no WebGPU here (navigator.gpu is missing)'
  if (typeof wasm?.Suspending !== 'function' || typeof wasm?.promising !== 'function')
    return 'no WebAssembly JSPI here (WebAssembly.Suspending and promising)'
  return null
}

// Immich fork (Apache-2.0 §4(b) change notice): the most storage buffers one of the WebGPU module's
// kernels may bind: WebGPU's default per-stage limit, which every adapter allows
// (engine/web/bundle.mjs checks the built module against it). An adapter that allowed fewer could
// not build the pipelines, so the engine would go to the CPU before loading the module rather than
// fail in its warm-up.
export const WEBGPU_STORAGE_BUFFERS = 8
let adapterShortfall
/**
 * Resolves why `gpu`'s adapter will not do for the engine's kernels, in words, or null when it will;
 * asks once. A fallback adapter (software, such as SwiftShader in a browser without GPU access)
 * would develop slower than the CPU's own kernels, and take minutes to warm up.
 */
export function webgpuAdapterShortfall(gpu) {
  adapterShortfall ??= (async () => {
    try {
      const adapter = await gpu?.requestAdapter()
      if (!adapter) return 'WebGPU offers no adapter here'
      const info = adapter.info ?? {}
      if (info.isFallbackAdapter ?? adapter.isFallbackAdapter)
        return `the only WebGPU adapter is a software one (${[info.vendor, info.architecture].filter(Boolean).join(' ') || 'a fallback adapter'}), slower than the CPU`
      const allowed = adapter.limits?.maxStorageBuffersPerShaderStage ?? 0
      if (allowed < WEBGPU_STORAGE_BUFFERS)
        return `the WebGPU adapter allows ${allowed} storage buffers per kernel and the engine needs ${WEBGPU_STORAGE_BUFFERS}`
      return null
    } catch (error) {
      return `asking WebGPU for an adapter failed (${error?.message ?? error})`
    }
  })()
  return adapterShortfall
}

/** Resolves whether `gpu`'s adapter will do for the engine's kernels (webgpuAdapterShortfall). */
export async function webgpuAdapterSuffices(gpu) {
  return !(await webgpuAdapterShortfall(gpu))
}

export function createRuntimeLoader(resolveUrl, importModule = url => import(/* @vite-ignore */ url)) {
  const promises = new Map(), aborted = new WeakSet()
  return {
    load(kind) {
      if (!promises.has(kind)) {
        let module
        const url = resolveUrl(kind)
        const promise = importModule(url).then(({ default: factory }) => factory({
          locateFile: name => relatedAssetUrl(name, url),
          onAbort() {
            if (module) aborted.add(module)
            promises.delete(kind)
          },
        })).then(value => (module = value)).catch(error => {
          promises.delete(kind)
          throw error
        })
        promises.set(kind, promise)
      }
      return promises.get(kind)
    },
    forget(kind) { promises.delete(kind) },
    wasAborted(module) { return aborted.has(module) },
  }
}
