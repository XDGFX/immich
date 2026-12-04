// Immich fork: when the preview renders and at what size. It draws at screen resolution; while a
// slider is dragged and the last frame missed its budget it draws at half, and the frame after the
// slider is let go is full again. Requests that arrive during a frame collapse into the latest.
import type { EngineRequest } from '@immich/edit-model';

/** A preview frame slower than this drops resolution while a slider is dragged. */
export const FRAME_BUDGET_MS = 50;

export type Resolution = 'full' | 'reduced';

type Options<R> = {
  render: (request: EngineRequest, maxEdge: number) => Promise<R>;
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
      const resolution: Resolution = dragging && this.#slow ? 'reduced' : 'full';
      const edge = this.options.fullEdge();
      const started = now();
      const result = await this.options.render(request, resolution === 'reduced' ? Math.round(edge / 2) : edge);
      this.#slow = now() - started > FRAME_BUDGET_MS;
      this.options.onFrame(result, resolution);
    }
  }
}
