<script lang="ts">
  // PROTOTYPE, throwaway (XDGFX/immich#26): one lens drawn side-on in hairlines. `scale` is px per
  // mm, so lenses drawn at one scale sit at true relative size. `upright` stands it on its mount.
  import { bounds, extension, generate, type Detail, type Lens } from './lens-icons.ts';

  let {
    lens,
    scale,
    detail = 'engraved',
    focal,
    upright = false,
    stroke = 1,
  }: { lens: Lens; scale: number; detail?: Detail; focal?: number; upright?: boolean; stroke?: number } = $props();

  const ext = $derived(extension(lens, focal));
  const prims = $derived(generate(lens, { detail, ext, pxPerMm: scale }));
  const box = $derived.by(() => {
    const b = bounds(lens, ext);
    const pad = detail === 'drawing' ? 12 : 1;
    const x = b.x0 - (detail === 'drawing' ? 10 : 1);
    const w = b.x1 - x + 1;
    const top = -b.r - 1;
    const h = b.r * 2 + pad + 1;
    return { x, w, top, h };
  });
  // Upright: rotate so the front points up and the mount sits on the baseline.
  const vb = $derived(
    upright ? `${box.top} ${-box.x - box.w} ${box.h} ${box.w}` : `${box.x} ${box.top} ${box.w} ${box.h}`,
  );
</script>

<svg
  class="lens"
  viewBox={vb}
  width={(upright ? box.h : box.w) * scale}
  height={(upright ? box.w : box.h) * scale}
  style:--sw={stroke}
  role="img"
  aria-label={lens.name}
>
  <g transform={upright ? 'rotate(-90)' : undefined}>
    {#each prims as p, i (i)}
      {#if p.t === 'poly'}
        <polygon class={p.cls} points={p.pts.map((q) => q.join(',')).join(' ')} />
      {:else if p.t === 'line'}
        <line class={p.cls} x1={p.x1} y1={p.y1} x2={p.x2} y2={p.y2} />
      {:else if p.t === 'path'}
        <path class={p.cls} d={p.d} />
      {:else if !upright}
        <text class={p.cls} x={p.x} y={p.y} text-anchor={p.anchor}>{p.s}</text>
      {/if}
    {/each}
  </g>
</svg>

<style>
  .lens {
    display: block;
    overflow: visible;
  }
  polygon,
  line,
  path {
    fill: none;
    stroke: currentColor;
    stroke-width: var(--sw);
    vector-effect: non-scaling-stroke;
    stroke-linejoin: round;
  }
  /* Filled with the background so parts in front hide the ones behind (hood over barrel). */
  .body {
    fill: var(--panel, #000);
  }
  .tex {
    opacity: 0.38;
  }
  .glass {
    opacity: 0.7;
  }
  .dim {
    opacity: 0.4;
  }
  text {
    fill: currentColor;
    stroke: none;
    font-family: var(--sans);
    font-size: 4.2px;
    font-variant-numeric: tabular-nums;
  }
  .dimtext {
    opacity: 0.6;
  }
  .label {
    font-size: 3.2px;
    opacity: 0.55;
  }
</style>
