<script lang="ts">
  // Immich fork: the photo, drawn live by the browser engine at screen resolution, with compare
  // (before in place, a draggable split, or side by side). While a slider is dragged and a frame
  // misses its budget, tone and colour preview at half resolution until the slider is let go.
  // Without an engine bundle it shows Immich's preview, unedited, so the editor still works.
  import { type Darkroom } from '#lib/darkroom/darkroom.svelte.ts';
  import { FRAME_BUDGET_MS, renderRequest } from '#lib/darkroom/preview-engine.ts';
  import type { Pixels } from '#lib/darkroom/scopes.ts';
  import { loadEngine, type Engine } from '#lib/engine/engine.ts';
  import { getAssetMediaUrl } from '#lib/utils.ts';
  import { toEngineRequest, type EngineRequest } from '@immich/edit-model';
  import { AssetMediaSize, type AssetResponseDto } from '@immich/sdk';
  import { onDestroy, onMount } from 'svelte';

  let { asset, darkroom, onframe }: { asset: AssetResponseDto; darkroom: Darkroom; onframe: (frame: Pixels) => void } =
    $props();

  type Status = 'loading' | 'ready' | 'unavailable';
  let status = $state<Status>('loading');
  let engine: Engine | undefined;
  let image: unknown;
  let session: unknown;
  let beforeSession: unknown;
  let after = $state.raw<HTMLCanvasElement>();
  let before = $state.raw<HTMLCanvasElement>();
  let beforeOf: string | undefined;
  let stage = $state<HTMLElement>();
  let resolution = $state<'full' | 'reduced'>('full');

  const fallback = $derived(
    getAssetMediaUrl({ id: asset.id, size: AssetMediaSize.Preview, cacheKey: asset.thumbhash, edited: false }),
  );

  const fullEdge = () => {
    const rect = stage?.getBoundingClientRect();
    return Math.round(Math.max(rect?.width ?? 1600, rect?.height ?? 1600) * (globalThis.devicePixelRatio || 1));
  };

  const copy = (source: HTMLCanvasElement) => {
    const canvas = document.createElement('canvas');
    canvas.width = source.width;
    canvas.height = source.height;
    canvas.getContext('2d')?.drawImage(source, 0, 0);
    return canvas;
  };

  let busy = false;
  let pending: { request: EngineRequest; dragging: boolean } | undefined;
  let slow = false;

  const draw = async (request: EngineRequest, dragging: boolean) => {
    if (!engine || !image) {
      return;
    }
    if (busy) {
      pending = { request, dragging };
      return;
    }
    busy = true;
    try {
      const reduced = dragging && slow;
      const started = performance.now();
      const result = await renderRequest(
        engine,
        session,
        image,
        request,
        reduced ? Math.round(fullEdge() / 2) : fullEdge(),
      );
      slow = performance.now() - started > FRAME_BUDGET_MS;
      resolution = reduced ? 'reduced' : 'full';
      after = copy(result.canvas);
      onframe({ pixels: result.pixels, width: result.width, height: result.height });
    } catch (error) {
      console.warn('[darkroom] preview failed', error);
    } finally {
      busy = false;
      const next = pending;
      pending = undefined;
      if (next) {
        void draw(next.request, next.dragging);
      }
    }
  };

  const drawBefore = async () => {
    const key = JSON.stringify(darkroom.opened);
    if (!engine || !image || beforeOf === key) {
      return;
    }
    beforeOf = key;
    const result = await renderRequest(engine, beforeSession, image, toEngineRequest(darkroom.opened), fullEdge());
    before = copy(result.canvas);
  };

  onMount(async () => {
    try {
      engine = await loadEngine();
      const response = await fetch(getAssetMediaUrl({ id: asset.id, size: AssetMediaSize.Original }));
      if (!response.ok) {
        throw new Error(`The original could not be fetched: ${response.status}`);
      }
      const file = new File([await response.blob()], asset.originalFileName);
      image = await engine.openOriginal(file);
      session = engine.createSession();
      beforeSession = engine.createSession();
      status = 'ready';
    } catch (error) {
      console.info('[darkroom] showing the unedited preview:', error);
      status = 'unavailable';
    }
  });

  onDestroy(() => {
    engine = undefined;
  });

  $effect(() => {
    const request = toEngineRequest($state.snapshot(darkroom.edit));
    const dragging = darkroom.dragging;
    if (status === 'ready') {
      void draw(request, dragging);
    }
  });

  $effect(() => {
    if (status === 'ready' && (darkroom.showingBefore || darkroom.compare !== 'edit')) {
      void drawBefore();
    }
  });

  const paint = (canvas: HTMLCanvasElement, source: HTMLCanvasElement | undefined) => {
    const update = (next: HTMLCanvasElement | undefined) => {
      if (!next) {
        return;
      }
      canvas.width = next.width;
      canvas.height = next.height;
      canvas.getContext('2d')?.drawImage(next, 0, 0);
    };
    update(source);
    return { update };
  };

  const dragSplit = (event: PointerEvent) => {
    const frame = (event.currentTarget as HTMLElement).parentElement!;
    const move = (moveEvent: PointerEvent) => {
      const rect = frame.getBoundingClientRect();
      darkroom.split = Math.min(1, Math.max(0, (moveEvent.clientX - rect.left) / rect.width));
    };
    const stop = () => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', stop);
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', stop);
    event.preventDefault();
  };
</script>

{#snippet view(which: 'before' | 'after')}
  {#if status === 'ready'}
    <canvas class="photo" data-view={which} use:paint={which === 'before' ? before : after}></canvas>
  {:else}
    <img class="photo" data-view={which} src={fallback} alt={asset.originalFileName} draggable="false" />
  {/if}
{/snippet}

<div
  class="stage"
  bind:this={stage}
  data-testid="darkroom-preview"
  data-engine={status}
  data-compare={darkroom.compare}
  data-showing={darkroom.showingBefore ? 'before' : 'after'}
  data-resolution={resolution}
>
  {#if darkroom.compare === 'side'}
    <div class="side">
      <figure>
        {@render view('before')}
        <figcaption>Before</figcaption>
      </figure>
      <figure>
        {@render view('after')}
        <figcaption>After</figcaption>
      </figure>
    </div>
  {:else if darkroom.compare === 'split'}
    <div class="split" style:--split={`${darkroom.split * 100}%`}>
      <div class="layer">{@render view('after')}</div>
      <div class="layer before-layer">{@render view('before')}</div>
      <button
        type="button"
        class="handle"
        aria-label="Drag to move the split"
        onpointerdown={dragSplit}
        data-testid="darkroom-split-handle"
      ></button>
      <span class="tag left">Before</span>
      <span class="tag right">After</span>
    </div>
  {:else}
    <div class="single">{@render view(darkroom.showingBefore ? 'before' : 'after')}</div>
    {#if darkroom.showingBefore}<span class="tag left">Before</span>{/if}
  {/if}
</div>

<style>
  .stage {
    position: relative;
    display: grid;
    flex: 1;
    min-height: 0;
    padding: 18px;
    background: var(--stage);
  }
  .single,
  .split,
  .side {
    position: relative;
    min-height: 0;
    min-width: 0;
  }
  .single,
  .layer {
    display: grid;
    place-items: center;
  }
  .photo {
    max-width: 100%;
    max-height: 100%;
    object-fit: contain;
  }
  .split .layer {
    position: absolute;
    inset: 0;
  }
  .split .before-layer {
    clip-path: inset(0 calc(100% - var(--split)) 0 0);
  }
  .handle {
    position: absolute;
    top: 0;
    bottom: 0;
    left: var(--split);
    width: 18px;
    margin-left: -9px;
    cursor: ew-resize;
  }
  .handle::after {
    content: '';
    position: absolute;
    top: 0;
    bottom: 0;
    left: 8px;
    width: 2px;
    background: var(--ink);
    box-shadow: 0 0 0 1px rgb(0 0 0 / 0.5);
  }
  .side {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 12px;
  }
  figure {
    display: grid;
    grid-template-rows: 1fr auto;
    place-items: center;
    min-height: 0;
    margin: 0;
  }
  figcaption,
  .tag {
    font-size: 12px;
    color: var(--muted);
  }
  .tag {
    position: absolute;
    top: 24px;
    padding: 2px 8px;
    border-radius: var(--r-sm);
    background: rgb(0 0 0 / 0.55);
    color: var(--ink);
  }
  .tag.left {
    left: 24px;
  }
  .tag.right {
    right: 24px;
  }
</style>
