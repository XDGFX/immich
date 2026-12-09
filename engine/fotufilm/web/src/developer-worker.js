import {
  createCpuDeveloper,
  developNormalReference,
  gpuShortfall,
  normalPack,
} from "./engine.js";

import {
  prepareFilmGpu,
  gpuFamily as family,
  gpuCompatible,
} from "./gpu-warmup.js";
import { createPresenter } from "./canvas-present.js";

let cpu,
  gpu,
  pack,
  preferGpu,
  warming = false,
  cancelled = false,
  nextRead = 0,
  // The three sources last sent to keep, newest first: a drag's frame, its half-size fallback and
  // the full one it returns to.
  kept = [];
// Draws frames into the canvas the page hands over ({ kind: "canvas" }), on the GPU.
const presenter = createPresenter();
const readyFamilies = new Set(),
  reads = new Map();
// Startup owns the GPU until every family has compiled. CPU work has a separate
// WASM heap and can continue while the GPU awaits asynchronous compilation.
async function warm() {
  warming = true;
  let reason = null;
  try {
    gpu = await prepareFilmGpu(
      (state) => self.postMessage({ kind: "warmup-progress", ...state }),
      readyFamilies,
    );
    gpu?.presentWith?.(presenter);
  } catch (error) {
    reason = error?.gpuFallback ?? `the GPU warm-up failed (${error?.message ?? error})`;
    if (!error?.gpuFallback) console.warn("GPU warm-up failed; continuing on the CPU:", error);
  } finally {
    preferGpu = !!gpu;
    warming = false;
    // The page says which: the GPU took over, or why not.
    self.postMessage({ kind: "gpu-ready", available: !!gpu, reason });
  }
}
// The packs the page has been told develop on the CPU although the GPU is ready.
const toldCpu = new WeakSet();
async function cpuFor(next) {
  if (cpu && !!cpu.pack?.transport !== !!next.transport) {
    cpu.dispose?.();
    cpu = null;
  }
  if (!cpu) {
    try {
      cpu = await createCpuDeveloper(next);
    } catch (error) {
      if (next.featureMask !== 1 << 29) throw error;
      cpu = { backend: "reference", develop: developNormalReference };
    }
  } else if (cpu.usePack) cpu.usePack(next);
  else if (next.featureMask !== 1 << 29) {
    cpu = await createCpuDeveloper(next);
  }
  return cpu;
}
self.onmessage = async ({ data }) => {
  if (data.kind === "pixels") {
    const read = reads.get(data.id);
    reads.delete(data.id);
    // Immich fork (Apache-2.0 §4(b) change notice): the array a resident source was sent as is
    // kept, and handed back (the same object) when the page says it still stands.
    if (data.keep) kept = [{ token: data.token, pixels: data.pixels }, ...kept].slice(0, 3);
    const held = data.kept && kept.find((item) => item.token === data.token);
    if (data.error) read?.reject(new Error(data.error));
    else if (data.kept)
      held
        ? read?.resolve(held.pixels)
        : read?.reject(new Error("The worker no longer holds this source."));
    else read?.resolve(data.pixels);
    return;
  }
  if (data.kind === "canvas") {
    // Immich fork (Apache-2.0 §4(b) change notice), ours: with no canvas given, the presenter draws on
    // one of its own and hands each frame over as an ImageBitmap, sent with the frame's result.
    if (data.canvas) presenter.setCanvas(data.canvas);
    else presenter.setCanvas(new OffscreenCanvas(1, 1), { bitmap: true });
    return;
  }
  if (data.kind === "cancel") {
    cancelled = true;
    return;
  }
  try {
    if (data.kind === "initialize") {
      pack = data.pack || normalPack();
      preferGpu = data.preferGpu;
      // The import placeholder needs only the scene-linear Normal transform.
      // Avoid another WASM heap alongside the RAW decoder and editing session.
      if (data.previewOnly)
        cpu = { backend: "reference", develop: developNormalReference };
      await cpuFor(pack);
      self.postMessage({ kind: "ready", backend: cpu.backend });
      if (preferGpu) void warm();
      else self.postMessage({ kind: "gpu-ready", available: false });
    } else if (data.kind === "develop") {
      cancelled = false;
      if (data.packChanged) pack = data.pack || normalPack();
      const source = {
        width: data.width,
        height: data.height,
        read(x, y, width, height) {
          const id = ++nextRead;
          return new Promise((resolve, reject) => {
            reads.set(id, { resolve, reject });
            self.postMessage({ kind: "read", id, x, y, width, height, held: kept.map((item) => item.token) });
          });
        },
      };
      let developer;
      if (
        gpu &&
        !warming &&
        gpuCompatible(pack) &&
        readyFamilies.has(family(pack))
      ) {
        developer = gpu;
        developer.usePack(pack);
      } else {
        developer = await cpuFor(pack);
        // The GPU is ready but cannot develop this film: say so once, and why.
        const reason = gpu && !warming ? gpuShortfall(pack) : null;
        if (reason && !toldCpu.has(pack)) {
          toldCpu.add(pack);
          self.postMessage({ kind: "gpu-skipped", stock: pack.stockId ?? null, reason });
        }
      }
      let result;
      try {
        result = await developer.develop(
          source,
          data.controls,
          progress,
          () => cancelled,
          data.output,
        );
      } catch (error) {
        if (developer !== gpu || cancelled) throw error;
        console.warn("GPU development failed; continuing on the CPU:", error);
        gpu?.dispose();
        gpu = null;
        preferGpu = false;
        developer = await cpuFor(pack);
        result = await developer.develop(
          source,
          data.controls,
          progress,
          () => cancelled,
          data.output,
        );
      }
      // Immich fork (Apache-2.0 §4(b) change notice), ours: a presented frame's sample is read back
      // after it, and sent on its own, tagged with the frame, when it lands.
      const pending = result?.sample;
      if (result) delete result.sample;
      self.postMessage(
        { kind: "result", result, backend: developer.backend },
        result ? [result.pixels.buffer, ...(result.bitmap ? [result.bitmap] : [])] : [],
      );
      const tag = data.output?.sampleTag ?? null;
      pending
        ?.then((sample) => {
          if (sample)
            self.postMessage(
              { kind: "sample", tag, pixels: sample.pixels, width: sample.width, height: sample.height },
              [sample.pixels.buffer],
            );
        })
        .catch(() => {});
    }
  } catch (error) {
    self.postMessage({
      kind: "error",
      message: error.message,
      fatal: !cpu || cpu.isAborted,
    });
  }
};
function progress(text) {
  self.postMessage({ kind: "progress", text });
}
