<script lang="ts">
  // PROTOTYPE, throwaway (XDGFX/immich#22). One mask painted onto a canvas, repainted in the same
  // frame as any change to it, so nothing flickers.
  import { paintMask, type Mask } from './mask-state.svelte.ts';
  import { protoEdit } from './prototype-state.svelte.ts';

  let {
    mask,
    kind,
    width,
    height,
    photo = null,
    colour = '#fff',
    filter = 'none',
    opacity = 1,
  }: {
    mask: Mask;
    kind: 'layer' | 'overlay' | 'thumb';
    width: number;
    height: number;
    photo?: HTMLImageElement | null;
    colour?: string;
    filter?: string;
    opacity?: number;
  } = $props();

  let cv = $state<HTMLCanvasElement>();
  const dpr = typeof window === 'undefined' ? 1 : Math.min(2, window.devicePixelRatio || 1);
  const pw = $derived(Math.max(1, Math.round(width * dpr)));
  const ph = $derived(Math.max(1, Math.round(height * dpr)));

  $effect(() => {
    if (!cv) return;
    // Size first so the paint lands on a canvas of the right size.
    cv.width = pw;
    cv.height = ph;
    const aspect = protoEdit.imageAspect;
    if (kind === 'layer') {
      if (photo) paintMask(cv, mask, aspect, { kind: 'layer', photo });
    } else if (kind === 'overlay') {
      paintMask(cv, mask, aspect, { kind: 'overlay', colour });
    } else {
      paintMask(cv, mask, aspect, { kind: 'thumb' });
    }
  });
</script>

<canvas bind:this={cv} style:width={`${width}px`} style:height={`${height}px`} style:filter style:opacity></canvas>

<style>
  canvas {
    position: absolute;
    inset: 0;
    display: block;
  }
</style>
