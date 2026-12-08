<script lang="ts">
  // Immich fork: the floating 1:1 loupe. Sharpening, noise reduction and grain are sized to the
  // original, so a photo fitted to the screen barely shows them; this draws a region of the
  // full-size render, one pixel to one pixel of the screen, the whole pipeline, through the bundle's
  // region render. It opens when a Detail control is used, or from the Detail panel's button; its
  // marker on the photo (DarkroomPreview) places it, and dragging it, or the arrow keys, look
  // elsewhere; its title bar moves the panel. A change is drawn here first: the preview waits for it
  // (Darkroom.loupeFirst). A pan of the view renders when it ends or rests, never per pointer move,
  // and a result that has been overtaken is not drawn.
  import type { Darkroom } from '#lib/darkroom/darkroom.svelte.ts';
  import { LOUPE_PAUSE_MS, panned, regionAt, type Size } from '#lib/darkroom/detail-region.ts';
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
  }: {
    room: Darkroom;
    /** The original as the preview opened it; undefined until then, and without an engine. */
    source: PreviewSource | undefined;
  } = $props();

  /** The share of the view an arrow key moves it by. */
  const KEY_STEP = 1 / 3;

  /** A render and what it was asked for, so a result that was overtaken can be told from the latest. */
  type Drawn = { result: RegionRender; region: EngineRegion; asked: number; key: string };
  /** A region refused for its grid stages is drawn from the whole frame at the fitted photo's size. */
  const fallbackEdge = () => fitEdge(innerWidth, innerHeight, ratio());

  let view = $state<HTMLElement>();
  let canvas = $state<HTMLCanvasElement>();
  /** The view's size in device pixels. */
  let size = $state.raw<Size>({ width: 0, height: 0 });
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
  /** Counts the grids built for a scaled region: the view is drawn again then. */
  let gridsBuilt = $state(0);

  const ratio = () => globalThis.devicePixelRatio || 1;
  /** The preview's own request for the edit as it stands. */
  const request = $derived(source ? source.requestFor($state.snapshot(room.edit) as Edit) : undefined);
  /** The frame the request renders: the photograph, or what a crop leaves of it. */
  const frame = $derived(source && request ? source.engine.frameSize(source.image, request) : undefined);
  const region = $derived(frame && size.width > 0 ? regionAt(frame, size, room.loupe.centre) : undefined);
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
      render: async (next) => {
        const started = { region: wanted!.region, asked, key: JSON.stringify(next) };
        mark('loupe:render', { ...started.region });
        try {
          const result = await renderRegion(engine, session, image, next, started.region, fallbackEdge());
          mark('loupe:rendered');
          return { ...started, result };
        } catch (error) {
          // The preview waits for nothing that will not come.
          room.loupeDrew(started.key);
          throw error;
        }
      },
      fullEdge: () => 0,
      onFrame: ({ result, region: rendered, asked: count, key }) => {
        room.loupeDrew(key);
        if (count !== asked || !canvas) {
          return;
        }
        frames += 1;
        drawn = rendered;
        scaled = result.scaled;
        // Drawn again at one to one once the engine has the grids.
        void result.ready?.then(() => (gridsBuilt += 1));
        canvas.width = result.width;
        canvas.height = result.height;
        canvas.style.width = `${result.width / ratio()}px`;
        canvas.style.height = `${result.height / ratio()}px`;
        canvas.getContext('2d')?.drawImage(result.canvas, 0, 0);
      },
    });
    // Its session ends with its source, or when the loupe closes: the engine frees it only then.
    return () => void engine.disposeSession(session).catch(() => {});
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
    // Drawn again once the GPU is warm, and once the grids a scaled region waited for are built.
    void gpuReady;
    void gridsBuilt;
    if (!room.loupe.open || !renderer || !region || !request) {
      return;
    }
    wanted = { request, region };
    asked += 1;
    clearTimeout(pause);
    // While the view itself is being dragged, wait for the drag to end or to rest; an edit's
    // change, a slider's drag included, is drawn at once, ahead of the preview.
    if (panning) {
      pause = setTimeout(render, LOUPE_PAUSE_MS);
    } else {
      render();
    }
    return () => clearTimeout(pause);
  });

  const pan = (dx: number, dy: number) => {
    if (frame && region) {
      room.loupe.centre = panned(frame, region, dx, dy);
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

  let panel = $state<HTMLElement>();

  /** The title bar moves the panel, kept on screen. */
  const move = (event: PointerEvent) => {
    if (!panel) {
      return;
    }
    const rect = panel.getBoundingClientRect();
    const grab = { x: event.clientX - rect.left, y: event.clientY - rect.top };
    const follow = (moveEvent: PointerEvent) => {
      room.loupe.at = {
        x: Math.min(innerWidth - rect.width, Math.max(0, moveEvent.clientX - grab.x)),
        y: Math.min(innerHeight - rect.height, Math.max(0, moveEvent.clientY - grab.y)),
      };
    };
    const stop = () => {
      removeEventListener('pointermove', follow);
      removeEventListener('pointerup', stop);
    };
    addEventListener('pointermove', follow);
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

{#if room.loupe.open}
  <div
    class="loupe"
    bind:this={panel}
    role="dialog"
    aria-label={$t('darkroom_loupe')}
    style:left={room.loupe.at ? `${room.loupe.at.x}px` : null}
    style:top={room.loupe.at ? `${room.loupe.at.y}px` : null}
    data-testid="darkroom-loupe"
    data-status={status}
    data-frame={frame ? `${frame.width}x${frame.height}` : ''}
    data-region={region ? `${region.x},${region.y},${region.width},${region.height}` : ''}
    data-drawn={drawn ? `${drawn.x},${drawn.y},${drawn.width},${drawn.height}` : ''}
    data-frames={frames}
  >
    <header>
      <button type="button" class="title" aria-label={$t('darkroom_loupe_move')} onpointerdown={move}>
        {$t('darkroom_loupe')}
      </button>
      <button
        type="button"
        class="close"
        aria-label={$t('darkroom_loupe_close')}
        onclick={() => (room.loupe.open = false)}>×</button
      >
    </header>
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
        {$t('darkroom_loupe_caption', {
          values: { x: Math.round(region.x + region.width / 2), y: Math.round(region.y + region.height / 2) },
        })}
      {/if}
    </p>
  </div>
{/if}

<style>
  .loupe {
    position: fixed;
    right: 340px;
    bottom: 120px;
    z-index: 20;
    width: 300px;
    padding: 6px 8px 8px;
    border-radius: var(--r-sm);
    background: var(--panel, rgb(20 20 20 / 0.94));
    box-shadow:
      0 8px 24px rgb(0 0 0 / 0.45),
      inset 0 0 0 1px var(--line-strong);
  }
  .loupe[style*='left'] {
    right: auto;
    bottom: auto;
  }
  header {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-bottom: 6px;
  }
  .title {
    flex: 1;
    text-align: left;
    color: var(--muted);
    font-size: 12px;
    cursor: move;
    touch-action: none;
  }
  .close {
    padding: 0 6px;
    color: var(--muted);
    font-size: 16px;
    line-height: 1;
  }
  .view {
    display: grid;
    place-items: center;
    width: 100%;
    height: 220px;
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
