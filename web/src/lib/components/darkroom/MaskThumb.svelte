<script lang="ts">
  // Immich fork: a mask in the list, white on black, redrawn whenever its shape changes.
  import { paintMask } from '#lib/darkroom/mask-paint.ts';
  import type { MaskView } from '#lib/darkroom/mask-view.ts';
  import type { Mask } from '@immich/edit-model';

  let {
    mask,
    raster,
    width = 36,
    height = 26,
  }: { mask: Mask; raster: MaskView; width?: number; height?: number } = $props();

  let canvas = $state<HTMLCanvasElement>();
  $effect(() => {
    if (canvas) {
      paintMask(canvas, mask, raster, { kind: 'thumb' });
    }
  });
</script>

<canvas bind:this={canvas} width={width * 2} height={height * 2}></canvas>

<style>
  canvas {
    display: block;
    width: 100%;
    height: 100%;
  }
</style>
