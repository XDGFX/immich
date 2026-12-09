import { webgpuRuntimeShortfall } from "./runtime-assets.js";
import { yieldToBrowser } from "./yield.js";
import { createDeveloperConnection } from "./developer-connection.js";

// Kernels, shader compilation, metering and output encoding run off the UI thread.
// Pull bounded source strips on demand; never clone the full-resolution photograph.
export async function createBackgroundDeveloper(
  pack,
  onProgress = () => {},
  onRendererReady = () => {},
  options = {},
) {
  const worker = createDeveloperConnection(options);
  let gpuReadyResolve;
  const gpuReady = new Promise((resolve) => {
    gpuReadyResolve = resolve;
  });
  let active,
    currentPack = pack,
    uploadedPack = pack,
    closed = false,
    // The three arrays last sent for the worker to keep, newest first, and their tokens.
    sent = [],
    sends = 0;
  const ready = new Promise((resolve, reject) => {
    active = { resolve, reject, onProgress };
  });
  const developer = {
    backend: null,
    gpuReady,
    usePack(next) {
      currentPack = next;
    },
    get isAborted() {
      return closed;
    },
    /** Hands the worker an OffscreenCanvas to draw frames asked to be presented into, on the GPU. */
    presentTo(canvas) {
      // Immich fork (Apache-2.0 §4(b) change notice), ours: no canvas asks for frames as ImageBitmaps.
      if (!closed) worker.postMessage({ kind: "canvas", canvas: canvas ?? null }, canvas ? [canvas] : []);
    },
    develop(
      source,
      controls,
      report = () => {},
      stale = () => false,
      output = {},
    ) {
      if (closed)
        return Promise.reject(
          new Error("The background image engine is closed."),
        );
      if (active)
        return Promise.reject(
          new Error("Image developments must be serialized."),
        );
      return new Promise((resolve, reject) => {
        active = { resolve, reject, source, onProgress: report, stale };
        worker.postMessage({
          kind: "develop",
          width: source.width,
          height: source.height,
          controls,
          output,
          packChanged: currentPack !== uploadedPack,
          pack: currentPack !== uploadedPack ? currentPack : null,
        });
        uploadedPack = currentPack;
      });
    },
    dispose() {
      closed = true;
      options.signal?.removeEventListener("abort", abort);
      gpuReadyResolve(false);
      worker.terminate();
      active?.resolve(null);
      active = null;
    },
  };
  const abort = () => developer.dispose();
  options.signal?.addEventListener("abort", abort, { once: true });
  if (options.signal?.aborted) {
    developer.dispose();
    return ready;
  }
  worker.onerror = (event) => {
    const pending = active;
    active = null;
    developer.dispose();
    pending?.reject(
      new Error(event.message || "The background image engine stopped."),
    );
  };
  worker.onmessage = async ({ data, reply }) => {
    if (closed) return;
    // Immich fork (Apache-2.0 §4(b) change notice), ours: a presented frame's sample, read back after
    // its result: { tag, pixels, width, height }.
    if (data.kind === "sample") {
      options.onSample?.(data);
      return;
    }
    if (data.kind === "warmup-progress") {
      options.onWarmupProgress?.(data);
      return;
    }
    if (data.kind === "gpu-ready") {
      gpuReadyResolve(data.available);
      // Said on the page, where it is seen: the GPU took over, or why not.
      if (!closed && !options.previewOnly)
        console.info(
          data.available
            ? "[engine] the GPU is ready: frames develop on WebGPU from here"
            : `[engine] developing on the CPU: ${data.reason ?? "the GPU was not asked for"}`,
        );
      // Immich fork: told either way, so a page can stop waiting for a GPU that will not come.
      if (!closed) onRendererReady(data.available);
      return;
    }
    if (data.kind === "gpu-skipped") {
      if (!closed)
        console.info(
          `[engine] ${data.stock ?? "this film"} develops on the CPU: ${data.reason}`,
        );
      return;
    }
    const job = active;
    if (!job || closed) return;
    if (data.kind === "ready") {
      developer.backend = data.backend;
      active = null;
      job.resolve(developer);
    } else if (data.kind === "progress") {
      if (job.stale?.()) worker.postMessage({ kind: "cancel" });
      else job.onProgress(data.text);
    } else if (data.kind === "read") {
      // Immich fork (Apache-2.0 §4(b) change notice): a source that hands back the same array for
      // a region while it stands is sent once; after that the worker is told to use what it kept,
      // and the WebGPU developer finds its input still on the device (decodeRegion).
      const { source } = job;
      if (
        source.resident &&
        data.x === 0 &&
        data.y === 0 &&
        data.width === source.width &&
        data.height === source.height
      ) {
        try {
          const pixels = source.read(0, 0, source.width, source.height);
          // The worker names what it holds: a restarted worker holds nothing.
          const kept = sent.find(
            (item) => item.pixels === pixels && data.held?.includes(item.token),
          );
          globalThis.performance?.mark?.("engine:sent", {
            detail: { bytes: kept ? 0 : pixels.byteLength },
          });
          if (kept)
            reply({ kind: "pixels", id: data.id, token: kept.token, kept: true });
          else {
            const entry = { pixels, token: ++sends };
            sent = [entry, ...sent].slice(0, 3);
            reply({ kind: "pixels", id: data.id, token: entry.token, pixels, keep: true });
          }
        } catch (error) {
          if (!closed)
            reply({ kind: "pixels", id: data.id, error: error.message });
        }
        return;
      }
      try {
        const { x, y, width, height } = data;
        let pixels;
        const strip = Math.max(1, Math.floor(32768 / width));
        for (let row = 0; row < height; row += strip) {
          if (closed) return;
          if (job.stale()) {
            reply({ kind: "cancel" });
            reply({
              kind: "pixels",
              id: data.id,
              error: "Preview superseded.",
            });
            return;
          }
          const chunk = job.source.read(
            x,
            y + row,
            width,
            Math.min(strip, height - row),
          );
          pixels ??= new chunk.constructor(width * height * 4);
          pixels.set(chunk, row * width * 4);
          await yieldToBrowser();
        }
        if (!closed)
          reply({ kind: "pixels", id: data.id, pixels }, [pixels.buffer]);
      } catch (error) {
        if (!closed)
          reply({
            kind: "pixels",
            id: data.id,
            error: error.message,
          });
      }
    } else if (data.kind === "result" || data.kind === "error") {
      active = null;
      if (job.stale?.()) job.resolve(null);
      else if (data.kind === "error") {
        if (data.fatal || !job.source) developer.dispose();
        job.reject(new Error(data.message));
      } else {
        // Immich fork (Apache-2.0 §4(b) change notice): say which path developed the image,
        // whenever it changes, since the engine falls back from WebGPU to the CPU quietly.
        if (data.backend !== developer.backend || !developer.pathLogged) {
          developer.pathLogged = true;
          console.info(
            `[engine] developing on ${data.backend === "webgpu" ? "WebGPU" : `the CPU (wasm ${data.backend})`}`,
          );
        }
        developer.backend = data.backend;
        job.resolve(data.result);
      }
    }
  };
  const shortfall = webgpuRuntimeShortfall(navigator.gpu, WebAssembly);
  const preferGpu =
    !options.previewOnly && options.preferGpu !== false && !shortfall;
  if (!options.previewOnly && options.preferGpu !== false && shortfall)
    console.info(`[engine] developing on the CPU: ${shortfall}`);
  worker.start({
    kind: "initialize",
    pack,
    previewOnly: options.previewOnly === true,
    preferGpu,
  });
  return ready;
}
