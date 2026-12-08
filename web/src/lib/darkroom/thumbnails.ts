// Immich fork: small renders of the open photo through another edit, for the film browser's stocks
// and the presets panel. One at a time, after whatever the engine is already doing, so the main
// preview is never held up for long; each edit is rendered once and kept.
import { getEngine } from '#lib/darkroom/engine-instance.ts';
import type { Engine, EngineRender } from '#lib/engine/engine.ts';
import { getAssetMediaUrl } from '#lib/utils.ts';
import { toEngineRequest, type Edit } from '@immich/edit-model';
import { AssetMediaSize } from '@immich/sdk';

/** The long edge of a thumbnail, in pixels: two to a column of the right-hand panel, at 2×. */
export const THUMBNAIL_EDGE = 320;
/** How many thumbnails are kept; the oldest are dropped first. */
export const THUMBNAIL_LIMIT = 400;

type ThumbnailEngine = Pick<Engine, 'openOriginal' | 'createSession' | 'render' | 'disposeSession'>;

type Options = {
  engine: () => Promise<ThumbnailEngine>;
  /** The photo to render, as a file the engine can open. */
  file: (assetId: string) => Promise<File>;
  toUrl: (render: EngineRender) => string;
  limit?: number;
};

const aborted = () => new DOMException('The thumbnail is no longer wanted', 'AbortError');

export class Thumbnails {
  #cache = new Map<string, Promise<string>>();
  #queue: Promise<unknown> = Promise.resolve();
  /** Kept once it has failed: without an engine every thumbnail is a placeholder, without retrying. */
  #engine: Promise<ThumbnailEngine> | undefined;
  #source: { assetId: string; opened: Promise<{ image: unknown; session: unknown }> } | undefined;

  constructor(private readonly options: Options) {}

  /**
  The photo through an edit, as an image URL. Rejects without an engine, or when `signal` is aborted
  before its turn comes; neither is kept, so asking again tries again.
  */
  get(assetId: string, edit: Edit, signal?: AbortSignal): Promise<string> {
    // Thumbnails render from a developed preview, which has no camera profile to apply.
    const request = toEngineRequest(edit, { cameraProfile: null });
    const key = `${assetId}\n${JSON.stringify(request)}`;
    const cached = this.#cache.get(key);
    if (cached) {
      this.#cache.delete(key);
      this.#cache.set(key, cached);
      return cached;
    }
    const thumbnail = this.#queue.then(async () => {
      if (signal?.aborted) {
        throw aborted();
      }
      this.#engine ??= this.options.engine();
      const engine = await this.#engine;
      const { image, session } = await this.#open(engine, assetId);
      const render = await engine.render(session, image, request, { maxEdge: THUMBNAIL_EDGE });
      return this.options.toUrl(render);
    });
    // The next thumbnail waits a task, so a preview frame asked for meanwhile goes first.
    this.#queue = thumbnail.catch(() => {}).then(() => new Promise((resolve) => setTimeout(resolve, 0)));
    thumbnail.catch(() => this.#cache.delete(key));
    this.#cache.set(key, thumbnail);
    for (const old of this.#cache.keys()) {
      if (this.#cache.size <= (this.options.limit ?? THUMBNAIL_LIMIT)) {
        break;
      }
      this.#cache.delete(old);
    }
    return thumbnail;
  }

  #open(engine: ThumbnailEngine, assetId: string) {
    if (this.#source?.assetId !== assetId) {
      // The last photo's session ends once the thumbnails asked of it are done: the engine frees it only then.
      const previous = this.#source;
      if (previous) {
        void this.#queue
          .then(() => previous.opened)
          .then(({ session }) => engine.disposeSession(session))
          .catch(() => {});
      }
      const open = async () => ({
        image: await engine.openOriginal(await this.options.file(assetId)),
        session: engine.createSession(),
      });
      const opened = open();
      const source = { assetId, opened };
      opened.catch(() => {
        if (this.#source === source) {
          this.#source = undefined;
        }
      });
      this.#source = source;
    }
    return this.#source.opened;
  }
}

/** The editor's thumbnails, from Immich's preview of the photo (a small, developed image). */
export const thumbnails = new Thumbnails({
  engine: getEngine,
  file: async (assetId) => {
    const response = await fetch(getAssetMediaUrl({ id: assetId, size: AssetMediaSize.Preview, edited: false }));
    if (!response.ok) {
      throw new Error(`The preview could not be fetched: ${response.status}`);
    }
    const blob = await response.blob();
    return new File([blob], 'preview', { type: blob.type });
  },
  toUrl: ({ canvas }) => canvas.toDataURL('image/jpeg', 0.85),
});
