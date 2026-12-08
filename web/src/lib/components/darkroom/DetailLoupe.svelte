<script lang="ts">
  // Immich fork: the Detail panel's 1:1 view. Sharpening and noise reduction are sized to the
  // original, so a preview fitted to the screen barely shows them; this draws a region of the
  // full-size render, one pixel to one pixel of the screen, through the bundle's region render.
  // Drag it, or use the arrow keys, to look elsewhere in the frame. A region render is not cheap,
  // so it runs when a drag or a pan ends or pauses, never per pointer move, and a result that has
  // been overtaken is not drawn.
  import type { Darkroom } from '#lib/darkroom/darkroom.svelte.ts';
  import { LOUPE_PAUSE_MS, panned, regionAt, type Centre, type Size } from '#lib/darkroom/detail-region.ts';
  import { PreviewRenderer, fitEdge } from '#lib/darkroom/preview-renderer.ts';
  import type { PreviewSource } from '#lib/darkroom/preview-source.ts';
  import { renderRegion, type RegionRender } from '#lib/darkroom/region-render.ts';
  import { mark } from '#lib/darkroom/timing.ts';
  import type { EngineRegion } from '#lib/engine/engine.ts';
  import type { Edit, EngineRequest } from '@immich/edit-model';
  import { t } from 'svelte-i18n';

  let {
    room,
    source,
    active,
  }: {
    room: Darkroom;
    /** The original as the preview opened it; undefined until then, and without an engine. */
    source: PreviewSource | undefined;
    /** Whether the view is on show: a folded panel renders nothing. */
    active: boolean;
  } = $props();

  /** The share of the view an arrow key moves it by. */
  const KEY_STEP = 1 / 3;

  /** A render and what it was asked for, so a result that was overtaken can be told from the latest. */
  type Drawn = { result: RegionRender; region: EngineRegion; asked: number };
  /** A region refused for its grid stages is drawn from the whole frame at the fitted photo's size. */
  const fallbackEdge = () => fitEdge(innerWidth, innerHeight, ratio());

  let view = $state<HTMLElement>();
  let canvas = $state<HTMLCanvasElement>();
  /** The view's size in device pixels. */
  let size = $state.raw<Size>({ width: 0, height: 0 });
  let centre = $state.raw<Centre>({ x: 0.5, y: 0.5 });
  let panning = $state(false);
  let frames = $state(0);
  let failed = $state(false);
  /** The region on the canvas was drawn from the whole frame, scaled up. */
  let scaled = $state(false);
  let renderer = $state.raw<PreviewRenderer<Drawn>>();
  /** The region on the canvas now. */
  let drawn = $state.raw<EngineRegion>();
  /** What the next render draws; read when it starts, so the latest wins. */
  let wanted: { request: EngineRequest; region: EngineRegion } | undefined;
  /** Counts what has been asked for: a result with an older count is stale. */
  let asked = 0;
  let pause: ReturnType<typeof setTimeout> | undefined;
  /** Counts the session's GPU warming up: the view is drawn again then. */
  let gpuReady = $state(0);

  const ratio = () => globalThis.devicePixelRatio || 1;
  /** The preview's own request for the edit as it stands. */
  const request = $derived(source ? source.requestFor($state.snapshot(room.edit) as Edit) : undefined);
  /** The frame the request renders: the photograph, or what a crop leaves of it. */
  const frame = $derived(source && request ? source.engine.frameSize(source.image, request) : undefined);
  const region = $derived(frame && size.width > 0 ? regionAt(frame, size, centre) : undefined);
  const status = $derived(
    failed ? 'failed' : source ? (frames > 0 ? (scaled ? 'scaled' : 'ready') : 'rendering') : 'waiting',
  );
  /** Until the region wanted is drawn, the last one drawn slides with the pan. */
  const offset = $derived(
    drawn && region ? { x: (drawn.x - region.x) / ratio(), y: (drawn.y - region.y) / ratio() } : { x: 0, y: 0 },
  );

  $effect(() => {
    if (!view) {
      return;
    }
    const element = view;
    const measure = () => {
      const rect = element.getBoundingClientRect();
      size = { width: rect.width * ratio(), height: rect.height * ratio() };
    };
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    measure();
    return () => observer.disconnect();
  });

  $effect(() => {
    if (!source) {
      renderer = undefined;
      return;
    }
    const { engine, image } = source;
    const session = engine.createSession({ onGpuReady: () => (gpuReady += 1) });
    renderer = new PreviewRenderer<Drawn>({
      render: async (request) => {
        const started = { region: wanted!.region, asked };
        mark('loupe:render', { ...started.region });
        const result = await renderRegion(engine, session, image, request, started.region, fallbackEdge());
        mark('loupe:rendered');
        return { ...started, result };
      },
      fullEdge: () => 0,
      onFrame: ({ result, region: rendered, asked: count }) => {
        if (count !== asked || !canvas) {
          return;
        }
        frames += 1;
        drawn = rendered;
        scaled = result.scaled;
        canvas.width = result.width;
        canvas.height = result.height;
        canvas.style.width = `${result.width / ratio()}px`;
        canvas.style.height = `${result.height / ratio()}px`;
        canvas.getContext('2d')?.drawImage(result.canvas, 0, 0);
      },
    });
  });

  const render = () => {
    if (!renderer || !wanted) {
      return;
    }
    renderer.request(wanted.request, false).catch((error: unknown) => {
      console.warn('[darkroom] the 1:1 view failed', error);
      failed = true;
    });
  };

  $effect(() => {
    // Drawn again once the GPU is warm.
    void gpuReady;
    if (!active || !renderer || !region || !request) {
      return;
    }
    wanted = { request, region };
    asked += 1;
    clearTimeout(pause);
    // The preview draws a change first; this runs again once it has.
    if (room.previewing) {
      return;
    }
    // While a slider or the view itself is being dragged, wait for it to end or to rest.
    if (room.dragging || panning) {
      pause = setTimeout(render, LOUPE_PAUSE_MS);
    } else {
      render();
    }
    return () => clearTimeout(pause);
  });

  const pan = (dx: number, dy: number) => {
    if (frame && region) {
      centre = panned(frame, region, dx, dy);
    }
  };

  const drag = (event: PointerEvent) => {
    let last = { x: event.clientX, y: event.clientY };
    panning = true;
    const move = (moveEvent: PointerEvent) => {
      pan((moveEvent.clientX - last.x) * ratio(), (moveEvent.clientY - last.y) * ratio());
      last = { x: moveEvent.clientX, y: moveEvent.clientY };
    };
    const stop = () => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', stop);
      panning = false;
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', stop);
    event.preventDefault();
  };

  const onkeydown = (event: KeyboardEvent) => {
    if (!region) {
      return;
    }
    // An arrow moves the view over the photo, so the photo slides the other way.
    const steps: Record<string, [number, number]> = {
      ArrowLeft: [region.width * KEY_STEP, 0],
      ArrowRight: [-region.width * KEY_STEP, 0],
      ArrowUp: [0, region.height * KEY_STEP],
      ArrowDown: [0, -region.height * KEY_STEP],
    };
    const step = steps[event.key];
    if (step) {
      event.preventDefault();
      event.stopPropagation();
      pan(...step);
    }
  };
</script>

<div
  class="loupe"
  data-testid="darkroom-loupe"
  data-status={status}
  data-frame={frame ? `${frame.width}x${frame.height}` : ''}
  data-region={region ? `${region.x},${region.y},${region.width},${region.height}` : ''}
  data-drawn={drawn ? `${drawn.x},${drawn.y},${drawn.width},${drawn.height}` : ''}
  data-frames={frames}
>
  <button
    type="button"
    class="view"
    bind:this={view}
    disabled={!region}
    aria-label={$t('darkroom_loupe_pan')}
    data-keys="ArrowLeft ArrowRight ArrowUp ArrowDown"
    onpointerdown={drag}
    {onkeydown}
  >
    <canvas bind:this={canvas} style:transform={`translate(${offset.x}px, ${offset.y}px)`}></canvas>
  </button>
  <p class="caption">
    {#if status === 'waiting'}
      {$t('darkroom_loupe_unavailable')}
    {:else if status === 'failed'}
      {$t('darkroom_loupe_failed')}
    {:else if status === 'scaled'}
      {$t('darkroom_loupe_scaled')}
    {:else if region}
      {$t('darkroom_loupe_caption', { values: { x: region.x, y: region.y } })}
    {/if}
  </p>
</div>

<style>
  .loupe {
    padding-top: 8px;
  }
  .view {
    display: grid;
    place-items: center;
    width: 100%;
    height: 190px;
    overflow: hidden;
    border-radius: var(--r-sm);
    background: var(--raised);
    box-shadow: inset 0 0 0 1px var(--line);
    cursor: grab;
    touch-action: none;
  }
  .view:active {
    cursor: grabbing;
  }
  .view:disabled {
    cursor: default;
  }
  .caption {
    min-height: 18px;
    margin: 4px 0 0;
    color: var(--muted);
    font-size: 12.5px;
  }
</style>
