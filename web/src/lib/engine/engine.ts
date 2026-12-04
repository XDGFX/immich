// Immich fork: the browser engine (engine/web/immich-engine.js), loaded at runtime from the bundle
// engine/scripts/build-wasm.sh writes to static/engine. It is not part of the app's own build, so a
// checkout that has never built the engine still builds and tests.

export const ENGINE_URL = '/engine/immich-engine.js';
export const ENGINE_API_VERSION = 1;
/** Immich fork: version 2 bundles render the engine request (engine/request/README.md) in place of Fotufilm's edit. */
export const ENGINE_API_VERSIONS = [1, 2];

/** Which developer ran a render: WebGPU, or the CPU's wasm SIMD (or its scalar reference). */
export type EngineBackend = 'webgpu' | 'simd' | 'reference';

export type EngineRender = {
  canvas: HTMLCanvasElement;
  pixels: Uint8ClampedArray;
  width: number;
  height: number;
  backend: EngineBackend;
};

export type EngineEdit = { stock: string | null } & Record<string, unknown>;

export type Engine = {
  ENGINE_API_VERSION: number;
  stocks(): Promise<{ id: string; name: string }[]>;
  filmEdit(stock: string | null): EngineEdit;
  openOriginal(file: File, options?: { onProgress?: (text: string) => void }): Promise<unknown>;
  createSession(): unknown;
  render(
    session: unknown,
    image: unknown,
    edit: EngineEdit | object,
    options?: { maxEdge?: number; onProgress?: (text: string) => void },
  ): Promise<EngineRender>;
};

export class EngineUnavailableError extends Error {
  constructor(cause: unknown) {
    super('The browser engine is not built. Run engine/scripts/build-wasm.sh.', { cause });
    this.name = 'EngineUnavailableError';
  }
}

export const loadEngine = async (url = ENGINE_URL): Promise<Engine> => {
  let engine: Engine;
  try {
    engine = (await import(/* @vite-ignore */ url)) as Engine;
  } catch (error) {
    throw new EngineUnavailableError(error);
  }
  if (!ENGINE_API_VERSIONS.includes(engine.ENGINE_API_VERSION)) {
    throw new Error(
      `The browser engine bundle speaks version ${engine.ENGINE_API_VERSION}, not ${ENGINE_API_VERSIONS.join(' or ')}.`,
    );
  }
  return engine;
};
