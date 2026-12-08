// Immich fork: the darkroom's latency, read from the performance marks it and the engine leave
// (timing.ts; engine/web/immich-engine.js and render-session.js), one line a change, for the readout
// Shift+L shows. A change starts at its first input and is settled at the first paint of a frame
// whose render began once it was committed (a slider let go); the 1:1 view's and a zoomed region's
// renders are not the preview's and are left out.

/** A performance mark, as the readout is given it. */
export type Mark = { name: string; at: number; detail?: Record<string, unknown> | null };

export type ChangeLine = {
  /** Input to the first frame painted, and to the frame painted once the change was let go. */
  first: number;
  settled: number;
  backend: string;
  width: number;
  height: number;
  /** In the settled frame's render: the developer, our scene pass, and its way to the screen. */
  develop: number | null;
  scene: number | null;
  present: number | null;
};

export const formatLine = (line: ChangeLine) => {
  const step = (name: string, value: number | null) => (value === null ? '' : ` · ${name} ${Math.round(value)}`);
  const timing = `input→first ${Math.round(line.first)} ms, →settled ${Math.round(line.settled)} ms`;
  // A change made before the engine had a frame: there is no backend or size to report yet.
  if (line.width === 0 || line.height === 0) {
    return `${timing} · before the first frame`;
  }
  return (
    `${timing} · ${line.backend} · ` +
    `${line.width}×${line.height}${step('develop', line.develop)}${step('scene', line.scene)}${step('present', line.present)}`
  );
};

type Render = {
  afterCommit: boolean;
  framed?: number;
  scene?: number;
  developStart?: number;
  develop?: number;
  rendered?: number;
  width?: number;
  height?: number;
  backend?: string;
};

/** Takes marks in order and says each change's line once it has settled. */
export class LatencyReadout {
  #change: { at: number; committed: number | null; first: number | null } | null = null;
  #render: Render | null = null;
  /** When the darkroom opened, and how long until a frame was first developed on the GPU. */
  #opened: number | null = null;
  gpuAfter: number | null = null;

  constructor(private readonly onLine: (line: ChangeLine) => void) {}

  take({ name, at, detail }: Mark) {
    // The 1:1 view's and a zoomed view's renders are regions.
    if (detail?.region === true) {
      return;
    }
    switch (name) {
      case 'darkroom:opened': {
        this.#opened = at;
        this.gpuAfter = null;
        return;
      }
      case 'darkroom:input': {
        if (!this.#change) {
          this.#change = { at, committed: null, first: null };
        }
        return;
      }
      case 'darkroom:commit': {
        if (this.#change) {
          this.#change.committed = at;
        }
        return;
      }
      case 'darkroom:preview:render': {
        const committed = this.#change?.committed;
        this.#render = { afterCommit: committed !== null && committed !== undefined && at >= committed };
        return;
      }
    }
    const render = this.#render;
    if (!render) {
      return;
    }
    switch (name) {
      case 'engine:framed': {
        render.framed = at;
        break;
      }
      case 'engine:scene-passed': {
        if (render.framed !== undefined) {
          render.scene = at - render.framed;
        }
        break;
      }
      case 'engine:develop': {
        render.developStart = at;
        break;
      }
      case 'engine:developed': {
        if (render.developStart !== undefined) {
          render.develop = at - render.developStart;
        }
        break;
      }
      case 'darkroom:preview:rendered': {
        render.rendered = at;
        break;
      }
      case 'darkroom:preview:frame': {
        render.width = Number(detail?.width);
        render.height = Number(detail?.height);
        render.backend = String(detail?.backend ?? '?');
        if (this.#opened !== null && this.gpuAfter === null && render.backend === 'webgpu') {
          this.gpuAfter = at - this.#opened;
        }
        break;
      }
      case 'darkroom:preview:painted': {
        this.#painted(render, at);
        break;
      }
    }
  }

  #painted(render: Render, at: number) {
    this.#render = null;
    const change = this.#change;
    if (!change) {
      return;
    }
    change.first ??= at - change.at;
    if (!render.afterCommit) {
      return;
    }
    this.#change = null;
    this.onLine({
      first: change.first,
      settled: at - change.at,
      backend: render.backend ?? '?',
      width: render.width ?? 0,
      height: render.height ?? 0,
      develop: render.develop ?? null,
      scene: render.scene ?? null,
      present: render.rendered === undefined ? null : at - render.rendered,
    });
  }
}
