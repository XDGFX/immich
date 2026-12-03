<script lang="ts">
  // PROTOTYPE, throwaway (XDGFX/immich#9). CSS filters stand in for the engine's live preview.
  import { getAssetMediaUrl } from '#lib/utils.ts';
  import { AssetMediaSize, type AssetResponseDto } from '@immich/sdk';
  import { protoEdit } from './prototype-state.svelte.ts';

  let { asset, mode = 'single' }: { asset: AssetResponseDto; mode?: 'single' | 'split' | 'side' } = $props();
  const src = $derived(getAssetMediaUrl({ id: asset.id, size: AssetMediaSize.Preview, cacheKey: asset.thumbhash, edited: false }));
  let split = $state(50);
  const noise =
    "url(\"data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='200' height='200'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='2'/></filter><rect width='100%' height='100%' filter='url(%23n)'/></svg>\")";
</script>

{#snippet edited()}
  <div class="relative h-full w-full overflow-hidden">
    <img {src} alt="" class="h-full w-full object-contain" style:filter={protoEdit.filter()} style:transform={protoEdit.transform()} draggable="false" />
    <div class="pointer-events-none absolute inset-0" style:background={protoEdit.vignette()}></div>
    <div class="pointer-events-none absolute inset-0 mix-blend-overlay" style:background-image={noise} style:opacity={protoEdit.grain()}></div>
  </div>
{/snippet}

{#snippet original()}
  <img {src} alt="" class="h-full w-full object-contain" draggable="false" />
{/snippet}

{#if mode === 'side'}
  <div class="grid h-full w-full grid-cols-2 gap-2">
    <div class="relative">{@render original()}<span class="absolute top-2 left-2 rounded bg-black/60 px-2 text-xs">Before</span></div>
    <div class="relative">{@render edited()}<span class="absolute top-2 left-2 rounded bg-black/60 px-2 text-xs">After</span></div>
  </div>
{:else if mode === 'split'}
  <div class="relative h-full w-full">
    {@render edited()}
    <div class="absolute inset-0" style:clip-path={`inset(0 ${100 - split}% 0 0)`}>{@render original()}</div>
    <div class="absolute top-0 bottom-0 w-0.5 bg-white" style:left={`${split}%`}></div>
    <input type="range" min="0" max="100" bind:value={split} class="absolute bottom-2 left-1/4 w-1/2 opacity-60" aria-label="Before/after split" />
  </div>
{:else}
  <div class="relative h-full w-full">
    {@render edited()}
    {#if protoEdit.showBefore}<span class="absolute top-2 left-2 rounded bg-black/60 px-2 text-xs">Before</span>{/if}
  </div>
{/if}
