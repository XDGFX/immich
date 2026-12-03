<script lang="ts">
  // PROTOTYPE, throwaway. Variant B, "Film first, one tool at a time": the photo takes the
  // full width; under it a shelf of films previewed on this photo, then one tool's controls
  // laid out flat. No side panels. Hold the photo (or \) for before. Keys 1–6 pick a tool.
  import { getAssetMediaUrl } from '#lib/utils.ts';
  import { AssetMediaSize, type AssetResponseDto } from '@immich/sdk';
  import Photo from './Photo.svelte';
  import { FILMS, GROUPS, PRESETS, protoEdit } from './prototype-state.svelte.ts';
  import Slider from './Slider.svelte';

  let { asset, onClose }: { asset: AssetResponseDto; onClose: () => void } = $props();

  const TOOLS = [...GROUPS.map((g) => ({ key: g.key, label: g.label })), { key: 'masks', label: 'Masks' }, { key: 'presets', label: 'Presets' }];
  let tool = $state('film');
  let showHistory = $state(false);
  const thumb = $derived(getAssetMediaUrl({ id: asset.id, size: AssetMediaSize.Thumbnail, cacheKey: asset.thumbhash, edited: false }));
  const group = $derived(GROUPS.find((g) => g.key === tool));

  function filmFilter(film: string) {
    return protoEdit.filter({ ...protoEdit.current, film }, false);
  }

  function onkeydown(e: KeyboardEvent) {
    if ((e.target as HTMLElement).closest('input, select, textarea')) {
      return;
    }
    const n = Number(e.key);
    if (n >= 1 && n <= TOOLS.length) {
      tool = TOOLS[n - 1].key;
    }
  }
</script>

<svelte:window {onkeydown} />

<div class="flex h-full flex-col">
  <header class="flex h-11 items-center gap-2 px-3 text-sm">
    <button type="button" class="rounded-full px-3 py-1 hover:bg-gray-800" onclick={onClose}>Cancel</button>
    <div class="flex-1"></div>
    <button type="button" class="rounded-full px-2 py-1 hover:bg-gray-800" onclick={() => protoEdit.undo()} title="⌘Z">↶</button>
    <button type="button" class="rounded-full px-2 py-1 hover:bg-gray-800" onclick={() => protoEdit.redo()} title="⇧⌘Z">↷</button>
    <div class="relative">
      <button type="button" class="rounded-full px-2 py-1 text-xs hover:bg-gray-800" onclick={() => (showHistory = !showHistory)}>
        {protoEdit.cursor} steps ▾
      </button>
      {#if showHistory}
        <div class="absolute right-0 z-10 mt-1 max-h-80 w-56 overflow-y-auto rounded-lg bg-gray-900 p-1 shadow-xl">
          {#each protoEdit.history as h, i (i)}
            <button type="button" class={['block w-full truncate rounded px-2 py-1 text-left text-xs', i === protoEdit.cursor && 'bg-gray-700', i > protoEdit.cursor && 'opacity-40']} onclick={() => protoEdit.jump(i)}>{h.label}</button>
          {/each}
        </div>
      {/if}
    </div>
    <button type="button" class="rounded-full px-3 py-1 text-xs hover:bg-gray-800" onclick={() => protoEdit.copy()}>{protoEdit.copied ? 'Copied ✓' : 'Copy edit'}</button>
    <button type="button" class="rounded-full bg-immich-dark-primary px-4 py-1 text-black" onclick={onClose}>Done</button>
  </header>

  <main
    class="min-h-0 flex-1 cursor-pointer px-6"
    role="presentation"
    onpointerdown={() => (protoEdit.showBefore = true)}
    onpointerup={() => (protoEdit.showBefore = false)}
    onpointerleave={() => (protoEdit.showBefore = false)}>
    <Photo {asset} />
  </main>
  <p class="text-center text-xs text-gray-500">Hold the photo or press \ to see the original</p>

  <section class="mx-auto w-full max-w-5xl px-4 pt-2">
    {#if tool === 'film'}
      <div class="flex gap-2 overflow-x-auto pb-2">
        {#each FILMS as f (f)}
          <button type="button" class="shrink-0 text-center text-xs" onclick={() => protoEdit.setFilm(f)}>
            <img src={thumb} alt="" class={['h-20 w-20 rounded-lg object-cover', protoEdit.current.film === f && 'ring-2 ring-immich-dark-primary']} style:filter={filmFilter(f)} />
            <span class="mt-1 block w-20 truncate">{f}</span>
          </button>
        {/each}
      </div>
    {/if}
    {#if tool === 'presets'}
      <div class="flex flex-wrap gap-2 py-2">
        {#each PRESETS as p (p.name)}
          <button type="button" class="rounded-full bg-gray-800 px-3 py-1 text-sm hover:bg-gray-700" onclick={() => protoEdit.applyPreset(p.name)}>{p.name}<span class="ml-1 text-xs text-gray-500">{p.group}</span></button>
        {/each}
        <button type="button" class="rounded-full border border-dashed border-gray-600 px-3 py-1 text-sm">+ Save current</button>
      </div>
    {:else if tool === 'masks'}
      <div class="flex items-start gap-3 py-2">
        <div class="flex flex-col gap-1 text-xs">
          <button type="button" class="rounded bg-gray-800 px-3 py-1" onclick={() => protoEdit.addMask('Brush')}>+ Brush</button>
          <button type="button" class="rounded bg-gray-800 px-3 py-1" onclick={() => protoEdit.addMask('Linear gradient')}>+ Linear</button>
          <button type="button" class="rounded bg-gray-800 px-3 py-1" onclick={() => protoEdit.addMask('Radial gradient')}>+ Radial</button>
        </div>
        <div class="flex flex-1 gap-2 overflow-x-auto">
          {#each protoEdit.current.masks as m (m.id)}
            <div class="w-48 shrink-0 rounded-lg bg-gray-900 p-2 text-xs">
              <div class="flex justify-between"><span>{m.name}</span><button type="button" onclick={() => protoEdit.removeMask(m.id)}>✕</button></div>
              <label>Exposure <input type="range" min="-3" max="3" step="0.1" bind:value={m.exposure} class="w-full" /></label>
            </div>
          {:else}
            <p class="text-xs text-gray-500">No masks. Add one, then paint or drag on the photo.</p>
          {/each}
        </div>
      </div>
    {:else if group}
      <div class="grid grid-cols-2 gap-x-8 md:grid-cols-3">
        {#each group.controls as c (c.key)}<Slider control={c} compact />{/each}
      </div>
    {/if}
  </section>

  <nav class="flex justify-center gap-1 py-3 text-sm">
    {#each TOOLS as t, i (t.key)}
      <button type="button" class={['rounded-full px-4 py-1.5', tool === t.key ? 'bg-white text-black' : 'text-gray-300 hover:bg-gray-800']} onclick={() => (tool = t.key)}>
        {t.label}<span class="ml-1 text-[10px] opacity-50">{i + 1}</span>
      </button>
    {/each}
  </nav>
</div>
