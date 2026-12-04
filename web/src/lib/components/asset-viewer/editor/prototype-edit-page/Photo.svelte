<script lang="ts">
  // PROTOTYPE, throwaway (XDGFX/immich#9). CSS filters stand in for the engine's live preview.
  // Follows protoEdit.compare: single, a split you drag, or side by side.
  import type { AssetResponseDto } from '@immich/sdk';
  import { previewUrl } from './media.ts';
  import { protoEdit } from './prototype-state.svelte.ts';

  let {
    asset,
    labelClass = 'rounded bg-black/60 px-2 py-0.5 text-xs text-white',
    handleClass = 'bg-white',
  }: { asset: AssetResponseDto; labelClass?: string; handleClass?: string } = $props();

  const src = $derived(previewUrl(asset));
  let split = $state(50);
  let box = $state<HTMLDivElement>();
  let dragging = false;

  function move(e: PointerEvent) {
    if (dragging && box) {
      const r = box.getBoundingClientRect();
      split = Math.min(100, Math.max(0, ((e.clientX - r.left) / r.width) * 100));
    }
  }

  const noise =
    "url(\"data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='200' height='200'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='2'/></filter><rect width='100%' height='100%' filter='url(%23n)'/></svg>\")";
</script>

{#snippet edited()}
  <div class="relative h-full w-full overflow-hidden">
    <img
      {src}
      alt=""
      class="h-full w-full object-contain"
      style:filter={protoEdit.filter()}
      style:transform={protoEdit.transform()}
      draggable="false"
      onload={(e) => {
        const i = e.currentTarget as HTMLImageElement;
        protoEdit.imageAspect = i.naturalWidth / i.naturalHeight || 1.5;
      }}
    />
    <div class="pointer-events-none absolute inset-0" style:background={protoEdit.vignette()}></div>
    <div
      class="pointer-events-none absolute inset-0 mix-blend-overlay"
      style:background-image={noise}
      style:opacity={protoEdit.grain()}
    ></div>
  </div>
{/snippet}

{#snippet original()}
  <img {src} alt="" class="h-full w-full object-contain" draggable="false" />
{/snippet}

{#if protoEdit.compare === 'side'}
  <div class="grid h-full w-full grid-cols-2 gap-3">
    <div class="relative min-w-0">
      {@render original()}<span class={['absolute top-3 left-3', labelClass]}>Before</span>
    </div>
    <div class="relative min-w-0">
      {@render edited()}<span class={['absolute top-3 left-3', labelClass]}>After</span>
    </div>
  </div>
{:else if protoEdit.compare === 'split'}
  <div
    bind:this={box}
    class="relative h-full w-full touch-none"
    role="presentation"
    onpointermove={move}
    onpointerup={() => (dragging = false)}
    onpointerleave={() => (dragging = false)}
  >
    {@render edited()}
    <div class="absolute inset-0" style:clip-path={`inset(0 ${100 - split}% 0 0)`}>{@render original()}</div>
    <button
      type="button"
      aria-label="Drag to compare"
      class="absolute top-0 bottom-0 w-6 -translate-x-1/2 cursor-ew-resize"
      style:left={`${split}%`}
      onpointerdown={(e) => {
        dragging = true;
        e.preventDefault();
      }}
    >
      <span class={['absolute top-0 bottom-0 left-1/2 w-px', handleClass]}></span>
    </button>
    <span class={['absolute top-3 left-3', labelClass]}>Before</span>
    <span class={['absolute top-3 right-3', labelClass]}>After</span>
  </div>
{:else}
  <div class="relative h-full w-full">
    {@render edited()}
    {#if protoEdit.showBefore}<span class={['absolute top-3 left-3', labelClass]}>Before</span>{/if}
    {#if protoEdit.hoverPreset}<span class={['absolute top-3 right-3', labelClass]}
        >Previewing {protoEdit.hoverPreset}</span
      >{/if}
  </div>
{/if}
