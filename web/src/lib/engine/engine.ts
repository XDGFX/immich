// Immich fork: the browser engine (engine/web/immich-engine.js), loaded at runtime from the bundle
// engine/scripts/build-wasm.sh writes to static/engine. It is not part of the app's own build, so a
// checkout that has never built the engine still builds and tests. Its API is version 11, which
// renders request version 6 (film settings and the print paper), ends a session on request, sends a
// presented frame's scope sample after the frame, and hands a presented frame over whole as an
// ImageBitmap (engine/request/README.md, "The browser bundle").

export const ENGINE_URL = '/engine/immich-engine.js';
export const ENGINE_API_VERSION = 11;

/** Which developer ran a render: WebGPU, or the CPU's wasm SIMD (or its scalar reference). */
export type EngineBackend = 'webgpu' | 'simd' | 'reference';

/** The colour space of a render's pixels: Display P3, or sRGB where page canvases have no P3 (Firefox). */
export type EngineColorSpace = 'display-p3' | 'srgb';

export type EngineRender = {
  canvas: HTMLCanvasElement;
  pixels: Uint8ClampedArray;
  width: number;
  height: number;
  backend: EngineBackend;
  /** Absent from a bundle older than this field: its pixels are Display P3. */
  colorSpace?: EngineColorSpace;
};

/**
A render drawn into the session's canvas on the GPU (`present`, after `presentTo`): no canvas of its
own and no pixels. It is done once drawn; its small sample (512 px on the long edge at most), for the
scopes, comes after to the session's `onSample`, tagged with `sampleTag`.
*/
export type EnginePresented = Omit<EngineRender, 'canvas'> & {
  canvas: null;
  /** The size of the frame's sample. */
  presented: { width: number; height: number };
  /** The tag its sample comes with: later frames' tags are larger. */
  sampleTag: number;
  /** The frame, whole, when presentTo was given no canvas: shown with a bitmaprenderer's transferFromImageBitmap. */
  bitmap: ImageBitmap | null;
};

/** A presented frame's sample, read back after the frame. */
export type EngineSample = { tag: number; pixels: Uint8ClampedArray; width: number; height: number };

type RenderOptions = {
  maxEdge?: number;
  onProgress?: (text: string) => void;
  region?: EngineRegion;
  /** A region's frame at this scale of the full-size frame (more than 0, at most 1; 1 by default). */
  scale?: number;
};

export type Engine = {
  ENGINE_API_VERSION: number;
  stocks(): Promise<{ id: string; name: string }[]>;
  openOriginal(file: File, options?: { onProgress?: (text: string) => void }): Promise<unknown>;
  /** The opened original's as-shot white as CIE 1931 xy, or null. */
  asShotWhite(image: unknown): { x: number; y: number } | null;
  /** Gives an opened original one of Adobe's camera profiles. Reached only through camera-profile.ts. */
  setCameraProfile(image: unknown, name: string, profile: Uint8Array): Promise<void> | void;
  /** The lens exports (since API version 5). Reached only through lens.ts. */
  setLensProfile?(image: unknown, profile: object, blob: Uint8Array): Promise<void> | void;
  lensfunMakers?(): Promise<{ maker: string; lenses: number }[]> | { maker: string; lenses: number }[];
  lensfunLenses?(maker: string): Promise<{ maker: string; model: string }[]> | { maker: string; model: string }[];
  /**
  The EXIF orientation (1–8) the decode applied to make the opened original's photograph, as
  `GET /original` reports it. Absent from a bundle built before the export.
  */
  orientation?(image: unknown): number;
  /**
  `onGpuReady`: called once the session's GPU warm-up has ended, with whether the GPU took over (then
  frames drawn on the CPU are worth redrawing). `onGpuProgress`: the warm-up as it compiles.
  */
  createSession(options?: {
    onGpuReady?: (available?: boolean) => void;
    onGpuProgress?: (state: { completed: number; total: number; label: string }) => void;
    /** A presented frame's sample, once read back. */
    onSample?: (sample: EngineSample) => void;
  }): unknown;
  /**
  Ends a session the caller is done with, letting go of what it holds of the originals it rendered:
  a session is never freed otherwise. Not to be rendered with again.
  */
  disposeSession(session: unknown): Promise<void>;
  /**
  Has the session's developer draw renders asked to `present` on the GPU; resolves whether it took it.
  Without a canvas, each presented render brings its frame as an ImageBitmap (`bitmap`) to show whole;
  with one (a page canvas's transferControlToOffscreen), it draws into that.
  */
  presentTo?(session: unknown, canvas?: OffscreenCanvas): Promise<boolean>;
  /**
  With `region`, that part of the render at `scale` of full size (the 1:1 view, a zoomed preview);
  `maxEdge` is then unread. A region whose grid stages need the whole frame rejects with `wholeFrame`.
  */
  render(
    session: unknown,
    image: unknown,
    request: object,
    options?: RenderOptions & { present?: false },
  ): Promise<EngineRender>;
  /**
  With `present`, a plain preview the WebGPU developer can draw goes to the session's canvas
  (`presentTo`); one it cannot is rendered as without.
  */
  render(
    session: unknown,
    image: unknown,
    request: object,
    /**
    `sample: false` reads no sample back (a drag's frames); the default reads one. `drag: true` draws
    a frame scaled into the canvas the settled frame sized, rather than resizing (and so clearing) it.
    */
    options: RenderOptions & { present: true; sample?: boolean; drag?: boolean },
  ): Promise<EngineRender | EnginePresented>;
  /**
  The size of the frame a request renders at full size, cropped and turned, which a region is
  given in; without a request, the photograph's.
  */
  frameSize(image: unknown, request?: object): { width: number; height: number };
  /**
  The part of the turned photograph that has pixels after the request's lens correction, a polygon
  of `[x, y]` in turned-photograph fractions: what a crop must stay inside.
  */
  validRegion(image: unknown, request: object): Promise<[x: number, y: number][]>;
  /** A film's own halation in the Effects panel's numbers; rejects for a film the bundle lacks. */
  filmHalation(stockId: string): Promise<{ amount: number; radius: number; colour: number }>;
};

/** Whole pixels of the full-size render. */
export type EngineRegion = { x: number; y: number; width: number; height: number };

export class EngineUnavailableError extends Error {
  constructor(cause: unknown) {
    super('The browser engine is not built. Run engine/scripts/build-wasm.sh.', { cause });
    this.name = 'EngineUnavailableError';
  }
}

/** A bundle built for another version of this API. */
export class EngineVersionError extends Error {
  constructor(readonly found: unknown) {
    super(`The browser engine bundle speaks version ${String(found)}, not ${ENGINE_API_VERSION}.`);
    this.name = 'EngineVersionError';
  }
}

/**
A page that is not a secure context (plain http to anything but localhost): the engine's workers
hash with `crypto.subtle` and WebGPU needs one, so the editor cannot run there.
*/
export class EngineInsecureContextError extends Error {
  constructor() {
    super('The editor needs a secure context: open Immich over HTTPS or on localhost.');
    this.name = 'EngineInsecureContextError';
  }
}

export const loadEngine = async (url = ENGINE_URL): Promise<Engine> => {
  if (typeof isSecureContext === 'boolean' && !isSecureContext) {
    throw new EngineInsecureContextError();
  }
  let engine: Engine;
  try {
    engine = (await import(/* @vite-ignore */ url)) as Engine;
  } catch (error) {
    throw new EngineUnavailableError(error);
  }
  if (engine.ENGINE_API_VERSION !== ENGINE_API_VERSION) {
    throw new EngineVersionError(engine.ENGINE_API_VERSION);
  }
  return engine;
};
