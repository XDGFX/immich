// Immich fork: when the preview renders and at what size. The fitted photo draws at FIT_RESOLUTION
// of the screen's pixels; while a slider is dragged it draws no larger than INTERACTIVE_EDGE (nor
// the settled size), and at half that if the last frame missed its budget; the frame after the
// slider is let go is full again. Requests that arrive during a frame collapse into the latest.
import type { EngineRequest } from '@immich/edit-model';

/** A preview frame slower than this drops resolution further while a slider is dragged. */
export const FRAME_BUDGET_MS = 50;
/** The long edge a drag's frames draw at most: Fotufilm Desktop's `maxInteractiveEdge`. */
export const INTERACTIVE_EDGE = 1600;
/** The fitted photo's pixels per device pixel on each side: one, the screen's own sharpness. */
export const FIT_RESOLUTION = 1;

/** The long edge the fitted photo settles at, on a stage of this CSS size and device pixel ratio. */
export const fitEdge = (width: number, height: number, ratio: number) =>
  Math.round(Math.max(width, height) * ratio * FIT_RESOLUTION);

export type Resolution = 'full' | 'reduced';

type Options<R> = {
  /** `dragging`: the frame is a slider drag's, which reads back no scope sample. */
  render: (request: EngineRequest, maxEdge: number, dragging: boolean) => Promise<R>;
  fullEdge: () => number;
  onFrame: (result: R, resolution: Resolution) => void;
  now?: () => number;
};

export class PreviewRenderer<R> {
  #slow = false;
  #running: Promise<void> | undefined;
  #next: { request: EngineRequest; dragging: boolean } | undefined;

  constructor(private readonly options: Options<R>) {}

  /** Asks for a frame; resolves once the latest request so far has been drawn. */
  request(request: EngineRequest, dragging: boolean): Promise<void> {
    this.#next = { request, dragging };
    this.#running ??= this.#drain().finally(() => (this.#running = undefined));
    return this.#running;
  }

  async #drain() {
    const now = this.options.now ?? (() => performance.now());
    while (this.#next) {
      const { request, dragging } = this.#next;
      this.#next = undefined;
      const full = this.options.fullEdge();
      const interactive = Math.min(full, INTERACTIVE_EDGE);
      const edge = dragging ? (this.#slow ? Math.round(interactive / 2) : interactive) : full;
      const resolution: Resolution = edge < full ? 'reduced' : 'full';
      const started = now();
      const result = await this.options.render(request, edge, dragging);
      this.#slow = now() - started > FRAME_BUDGET_MS;
      this.options.onFrame(result, resolution);
    }
  }
}
