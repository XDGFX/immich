import { ENGINE_API_VERSION } from '#lib/engine/engine.ts';
import type { EngineRequest } from '@immich/edit-model';
import type { Page } from '@playwright/test';

// Immich fork: a stand-in for the browser engine bundle, for specs about what the editor asks the
// engine to render. It has every export of the real bundle's API (engine/request/README.md, "The
// browser bundle"), draws nothing, and records what it is asked on window.__engine.

export type Region = { x: number; y: number; width: number; height: number };
/** `scale`: the frame a region is of, as a share of full size. */
export type Render = { request: EngineRequest; region: Region | null; scale: number; maxEdge: number | null };

/** What the stand-in recorded, in the order it was asked. */
export type Recorded = {
  /** Every render's request: the preview's whole frames and the 1:1 view's regions alike. */
  requests: EngineRequest[];
  renders: Render[];
  /** Camera profiles given: name and the blob's length. */
  profiles: [string, number][];
  /** Lens profiles given: the profile named and the blob's length. */
  lensProfiles: [{ source: string; file?: string; digest?: string }, number][];
  /** The request each `frameSize` call was given; null for the photograph's own size. */
  frameRequests: (EngineRequest | null)[];
  /** The request each `validRegion` call was given. */
  validRequests: EngineRequest[];
  /** Milliseconds a region render takes, for specs about renders that overlap. */
  delay: number;
  /** Milliseconds a whole frame's render takes, for specs about a slow change. */
  wholeDelay?: number;
  /** Sessions made and disposed, by id; renders asked of a disposed session. */
  sessions: { made: number[]; disposed: number[]; usedAfterDisposal: number };
  /** With presentSampleMs: each presented frame's tag and whether it asked for a sample; samples sent, by tag. */
  presented: { tag: number; sample: boolean }[];
  samplesSent: number[];
  /** Region renders refuse, as the engine does while a grid stage needs the whole frame. */
  wholeFrame?: boolean;
  /** With `wholeFrame`: the refusal's grids are built this many milliseconds later, and regions then pass. */
  gridsAfter?: number;
};

type Options = {
  version?: number;
  /** The full-size frame's size. */
  frame?: { width: number; height: number };
  /** A film's own halation, as `filmHalation` gives it. */
  filmHalation?: { amount: number; radius: number; colour: number };
  /** Lensfun's catalogue: each maker's lens models. */
  lensfun?: Record<string, string[]>;
  /** How far in from every edge a lens correction leaves the photograph without pixels, as a fraction. */
  lensInset?: number;
  /** The EXIF orientation the decode applied. */
  orientation?: number;
  /** A whole frame at the size asked for (`maxEdge`, in the frame's shape), not 4 × 3: for specs about its layout. */
  fullSize?: boolean;
  /** Milliseconds opening the original takes. */
  openMs?: number;
  /** Milliseconds after a session is made that its GPU is warm (halfway, its warm-up reports progress); never without. */
  gpuAfterMs?: number;
  /**
  With this, the stand-in presents (presentTo, `present`): a presented frame returns at once, and its
  scope sample, unless asked for none, comes to the session's onSample this many milliseconds later.
  */
  presentSampleMs?: number;
};

/** The stand-in bundle's source. */
export const standInEngine = ({
  version = ENGINE_API_VERSION,
  frame = { width: 3000, height: 2000 },
  filmHalation = { amount: 0, radius: 150, colour: 0 },
  lensfun = {},
  lensInset = 0,
  orientation = 1,
  fullSize = false,
  openMs = 0,
  gpuAfterMs,
  presentSampleMs,
}: Options = {}) => `
  const recorded = {
    requests: [], renders: [], profiles: [], lensProfiles: [], frameRequests: [], validRequests: [], delay: 0,
    sessions: { made: [], disposed: [], usedAfterDisposal: 0 },
    presented: [], samplesSent: [],
  };
  globalThis.__engine = recorded;
  const lensfun = ${JSON.stringify(lensfun)};
  export const ENGINE_API_VERSION = ${version};
  export const stocks = async () => [];
  export const openOriginal = async () => {
    await new Promise((resolve) => setTimeout(resolve, ${openMs}));
    return {};
  };
  export const asShotWhite = () => null;
  export const orientation = () => ${orientation};
  export const createSession = ({ onGpuReady, onGpuProgress, onSample } = {}) => {
    const after = ${gpuAfterMs ?? 'null'};
    if (after !== null) {
      setTimeout(() => onGpuProgress?.({ completed: 5, total: 10, label: 'Preparing colour films' }), after / 2);
      setTimeout(() => onGpuReady?.(true), after);
    }
    const id = recorded.sessions.made.length + 1;
    recorded.sessions.made.push(id);
    return { id, disposed: false, onSample, tags: 0 };
  };
  ${presentSampleMs === undefined ? '' : `export const presentTo = async () => true;`}
  export const disposeSession = async (session) => {
    session.disposed = true;
    recorded.sessions.disposed.push(session.id);
  };
  export const setCameraProfile = async (image, name, bytes) => { recorded.profiles.push([name, bytes.length]); };
  export const setLensProfile = async (image, profile, bytes) => { recorded.lensProfiles.push([profile, bytes.length]); };
  export const lensfunMakers = async () =>
    Object.entries(lensfun).map(([maker, models]) => ({ maker, lenses: models.length }));
  export const lensfunLenses = async (maker) =>
    (lensfun[maker] ?? []).map((model) => ({ maker, model, mounts: [], cropFactor: 1 }));
  export const builtInLens = () => null;
  export const frameSize = (image, request) => {
    recorded.frameRequests.push(request ?? null);
    return ${JSON.stringify(frame)};
  };
  export const validRegion = async (image, request) => {
    recorded.validRequests.push(request);
    const inset = request.lens ? ${lensInset} : 0;
    return [[inset, inset], [1 - inset, inset], [1 - inset, 1 - inset], [inset, 1 - inset]];
  };
  export const filmHalation = async () => (${JSON.stringify(filmHalation)});
  export const render = async (session, image, request, options = {}) => {
    if (session?.disposed) {
      recorded.sessions.usedAfterDisposal += 1;
      throw new Error('This session has been disposed.');
    }
    const region = options.region ?? null;
    const sampleMs = ${presentSampleMs ?? 'null'};
    if (options.present && sampleMs !== null && !region) {
      recorded.requests.push(request);
      recorded.renders.push({ request, region, scale: 1, maxEdge: options.maxEdge ?? null });
      const tag = ++session.tags;
      const sample = options.sample !== false;
      recorded.presented.push({ tag, sample });
      if (sample) {
        setTimeout(() => {
          recorded.samplesSent.push(tag);
          session.onSample?.({ tag, pixels: new Uint8ClampedArray(4 * 3 * 4).fill(128), width: 4, height: 3 });
        }, sampleMs);
      }
      return { canvas: null, presented: { width: 4, height: 3 }, sampleTag: tag, pixels: new Uint8ClampedArray(0), width: 4, height: 3, backend: 'webgpu' };
    }
    recorded.requests.push(request);
    recorded.renders.push({ request, region, scale: options.scale ?? 1, maxEdge: options.maxEdge ?? null });
    if (region && recorded.delay) {
      await new Promise((resolve) => setTimeout(resolve, recorded.delay));
    }
    if (!region && recorded.wholeDelay) {
      await new Promise((resolve) => setTimeout(resolve, recorded.wholeDelay));
    }
    if (region && recorded.wholeFrame) {
      // With gridsAfter, the grids are built that many milliseconds later, and regions then pass.
      const ready = recorded.gridsAfter === undefined
        ? null
        : new Promise((resolve) => setTimeout(() => resolve((recorded.wholeFrame = false)), recorded.gridsAfter));
      throw Object.assign(new Error('A grid stage needs the whole frame.'), { wholeFrame: true, ready });
    }
    const canvas = document.createElement('canvas');
    const edge = ${fullSize} ? (options.maxEdge ?? 1600) : 4;
    const [long, short] = [edge, ${fullSize} ? Math.round((edge * ${Math.min(frame.width, frame.height)}) / ${Math.max(frame.width, frame.height)}) : 3];
    const portrait = ${fullSize} && ${frame.height > frame.width};
    canvas.width = region ? region.width : portrait ? short : long;
    canvas.height = region ? region.height : portrait ? long : short;
    const pixels = new Uint8ClampedArray(canvas.width * canvas.height * 4);
    return { canvas, pixels, width: canvas.width, height: canvas.height, backend: 'simd' };
  };
`;

/** Serves the stand-in as the engine bundle. */
export const useStandInEngine = (page: Page, options?: Options) =>
  page.route('**/engine/immich-engine.js', (route) =>
    route.fulfill({ contentType: 'text/javascript', body: standInEngine(options) }),
  );

/** Answers every engine request with a module that throws: the editor then works without a preview. */
export const blockEngine = (page: Page) =>
  page.route('**/engine/**', (route) =>
    route.fulfill({ contentType: 'text/javascript', body: "throw new Error('No engine in this test');" }),
  );

/** What the stand-in has recorded; nothing yet while the page has not loaded it. */
export const recorded = (page: Page): Promise<Recorded> =>
  page.evaluate(
    () =>
      (globalThis as unknown as { __engine?: Recorded }).__engine ?? {
        requests: [],
        renders: [],
        profiles: [],
        lensProfiles: [],
        frameRequests: [],
        validRequests: [],
        delay: 0,
      },
  );

/** The last render of the whole frame (the preview), or of a region (the 1:1 view). */
export const lastRender = async (page: Page, kind: 'frame' | 'region') => {
  const { renders } = await recorded(page);
  return renders.findLast((render) => (render.region !== null) === (kind === 'region'));
};

/** What `pick` reads of the last request rendered as a whole frame or as a region; undefined before any. */
export const sent = async <T>(page: Page, kind: 'frame' | 'region', pick: (request: EngineRequest) => T) => {
  const render = await lastRender(page, kind);
  return render ? pick(render.request) : undefined;
};

export const regionRenders = async (page: Page) => {
  const { renders } = await recorded(page);
  return renders.filter((render) => render.region !== null);
};

export const regionCount = async (page: Page) => {
  const renders = await regionRenders(page);
  return renders.length;
};
