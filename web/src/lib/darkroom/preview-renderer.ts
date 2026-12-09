// Immich fork: when the preview renders and at what size. The fitted photo draws at FIT_RESOLUTION
// of the screen's pixels; while a slider is dragged it draws no larger than INTERACTIVE_EDGE (nor
// the settled size), and at half that once SLOW_FRAMES frames in a row have missed their budget,
// for the rest of that drag: one size a drag, as changing it mid-drag shows. The frame after the
// slider is let go is full again. Requests that arrive during a frame collapse into the latest.
import type { EngineRequest } from '@immich/edit-model';

/** A preview frame slower than this drops resolution further while a slider is dragged. */
export const FRAME_BUDGET_MS = 50;
/** How many drag frames in a row must miss their budget before the drag halves its frames. */
export const SLOW_FRAMES = 3;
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
  /** `version`: the version the frame's request was given (frame-versions.ts). */
  onFrame: (result: R, resolution: Resolution, version: number) => void;
  now?: () => number;
};

export class PreviewRenderer<R> {
  /** Drag frames in a row that missed their budget, and whether this drag has halved. */
  #slowInARow = 0;
  #halved = false;
  #running: Promise<void> | undefined;
  #next: { request: EngineRequest; dragging: boolean; version: number } | undefined;

  constructor(private readonly options: Options<R>) {}

  /** Asks for a frame; resolves once the latest request so far has been drawn. */
  request(request: EngineRequest, dragging: boolean, version = 0): Promise<void> {
    this.#next = { request, dragging, version };
    this.#running ??= this.#drain().finally(() => (this.#running = undefined));
    return this.#running;
  }

  async #drain() {
    const now = this.options.now ?? (() => performance.now());
    while (this.#next) {
      const { request, dragging, version } = this.#next;
      this.#next = undefined;
      const full = this.options.fullEdge();
      const interactive = Math.min(full, INTERACTIVE_EDGE);
      if (!dragging) {
        this.#slowInARow = 0;
        this.#halved = false;
      }
      const edge = dragging ? (this.#halved ? Math.round(interactive / 2) : interactive) : full;
      const resolution: Resolution = edge < full ? 'reduced' : 'full';
      const started = now();
      const result = await this.options.render(request, edge, dragging);
      if (dragging) {
        this.#slowInARow = now() - started > FRAME_BUDGET_MS ? this.#slowInARow + 1 : 0;
        this.#halved ||= this.#slowInARow >= SLOW_FRAMES;
      }
      this.options.onFrame(result, resolution, version);
    }
  }
}
