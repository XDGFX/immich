<script lang="ts">
  // PROTOTYPE, throwaway. Variant A, "Lightroom column": presets and history on the left,
  // every control in one scrolling accordion on the right, compare mode in the toolbar.
  import type { AssetResponseDto } from '@immich/sdk';
  import Photo from './Photo.svelte';
  import { FILMS, GROUPS, PRESETS, protoEdit } from './prototype-state.svelte.ts';
  import Slider from './Slider.svelte';

  let { asset, onClose }: { asset: AssetResponseDto; onClose: () => void } = $props();

  let open = $state<Record<string, boolean>>({ film: true, light: true, colour: false, detail: false, masks: false, crop: false });
  let compare = $state<'single' | 'split' | 'side'>('single');
  let leftOpen = $state(true);
</script>

<div class="flex h-full flex-col">
  <header class="flex h-12 items-center gap-3 border-b border-gray-800 px-3 text-sm">
    <button type="button" class="rounded px-2 py-1 hover:bg-gray-800" onclick={onClose}>✕</button>
    <span class="font-medium">{asset.originalFileName}</span>
    <button type="button" class="rounded px-2 py-1 text-xs hover:bg-gray-800" onclick={() => (leftOpen = !leftOpen)}>☰ Presets & history</button>
    <div class="flex-1"></div>
    <div class="flex overflow-hidden rounded border border-gray-700 text-xs">
      {#each [['single', 'Edited'], ['split', 'Split'], ['side', 'Side by side']] as [m, label] (m)}
        <button type="button" class={['px-2 py-1', compare === m && 'bg-gray-700']} onclick={() => (compare = m as typeof compare)}>{label}</button>
      {/each}
    </div>
    <button type="button" class="rounded px-2 py-1 hover:bg-gray-800" title="Undo (⌘Z)" onclick={() => protoEdit.undo()}>↶</button>
    <button type="button" class="rounded px-2 py-1 hover:bg-gray-800" title="Redo (⇧⌘Z)" onclick={() => protoEdit.redo()}>↷</button>
    <button type="button" class="rounded-full bg-immich-dark-primary px-4 py-1 text-black" onclick={onClose}>Save</button>
  </header>

  <div class="flex min-h-0 flex-1">
    {#if leftOpen}
      <aside class="w-56 overflow-y-auto border-r border-gray-800 p-3 text-sm">
        <h3 class="mb-1 text-xs tracking-wide text-gray-400 uppercase">Presets</h3>
        {#each ['Mine', 'Partial'] as group (group)}
          <p class="mt-2 text-xs text-gray-500">{group}</p>
          {#each PRESETS.filter((p) => p.group === group) as p (p.name)}
            <button type="button" class="block w-full rounded px-2 py-1 text-left hover:bg-gray-800" onclick={() => protoEdit.applyPreset(p.name)}>{p.name}</button>
          {/each}
        {/each}
        <button type="button" class="mt-2 text-xs text-immich-dark-primary">+ Save current as preset…</button>

        <h3 class="mt-6 mb-1 text-xs tracking-wide text-gray-400 uppercase">History</h3>
        {#each protoEdit.history as h, i (i)}
          <button
            type="button"
            class={['block w-full truncate rounded px-2 py-0.5 text-left text-xs', i === protoEdit.cursor ? 'bg-gray-700' : 'hover:bg-gray-800', i > protoEdit.cursor && 'opacity-40']}
            onclick={() => protoEdit.jump(i)}>{h.label}</button>
        {/each}
      </aside>
    {/if}

    <main class="min-w-0 flex-1 p-4">
      <Photo {asset} mode={compare} />
    </main>

    <aside class="w-90 overflow-y-auto border-l border-gray-800 text-sm">
      <div class="m-3 h-20 rounded bg-gradient-to-r from-gray-900 via-gray-600 to-gray-200 opacity-40" title="Histogram (placeholder)"></div>

      {#snippet section(key: string, label: string, count: number)}
        <button type="button" class="flex w-full items-center justify-between border-t border-gray-800 px-3 py-2 hover:bg-gray-900" onclick={() => (open[key] = !open[key])}>
          <span class="font-medium">{label}{#if count}<span class="ml-2 inline-block h-1.5 w-1.5 rounded-full bg-immich-dark-primary align-middle"></span>{/if}</span>
          <span class="text-gray-500">{open[key] ? '▾' : '▸'}</span>
        </button>
      {/snippet}

      {#each GROUPS as g (g.key)}
        {@render section(g.key, g.label, protoEdit.changedCount(g))}
        {#if open[g.key]}
          <div class="px-4 pb-3">
            {#if g.key === 'film'}
              <select
                class="mb-2 w-full rounded bg-gray-800 px-2 py-1"
                value={protoEdit.current.film}
                onchange={(e) => protoEdit.setFilm(e.currentTarget.value)}>
                {#each FILMS as f (f)}<option>{f}</option>{/each}
              </select>
            {/if}
            {#if g.key === 'crop'}
              <div class="mb-2 flex gap-1 text-xs">
                {#each ['Original', '1:1', '4:5', '3:2', '16:9'] as r (r)}<button type="button" class="rounded bg-gray-800 px-2 py-0.5">{r}</button>{/each}
              </div>
              <label class="mb-1 flex items-center gap-2 text-xs"><input type="checkbox" checked /> Lens profile: Fujifilm XF 23mm F2 (auto)</label>
            {/if}
            {#each g.controls as c (c.key)}<Slider control={c} />{/each}
          </div>
        {/if}
        {#if g.key === 'detail'}
          {@render section('masks', `Masks (${protoEdit.current.masks.length})`, protoEdit.current.masks.length)}
          {#if open.masks}
            <div class="px-4 pb-3">
              <div class="mb-2 flex gap-1 text-xs">
                <button type="button" class="rounded bg-gray-800 px-2 py-1" onclick={() => protoEdit.addMask('Brush')}>+ Brush</button>
                <button type="button" class="rounded bg-gray-800 px-2 py-1" onclick={() => protoEdit.addMask('Linear gradient')}>+ Linear</button>
                <button type="button" class="rounded bg-gray-800 px-2 py-1" onclick={() => protoEdit.addMask('Radial gradient')}>+ Radial</button>
              </div>
              {#each protoEdit.current.masks as m (m.id)}
                <div class="mb-2 rounded border border-gray-800 p-2">
                  <div class="flex justify-between text-xs"><span>{m.name}</span><button type="button" onclick={() => protoEdit.removeMask(m.id)}>🗑</button></div>
                  <label class="text-xs">Exposure <input type="range" min="-3" max="3" step="0.1" bind:value={m.exposure} class="w-full" /></label>
                </div>
              {/each}
            </div>
          {/if}
        {/if}
      {/each}

      <div class="flex gap-2 border-t border-gray-800 p-3 text-xs">
        <button type="button" class="rounded bg-gray-800 px-2 py-1" title="⇧⌘C" onclick={() => protoEdit.copy()}>{protoEdit.copied ? 'Copied ✓' : 'Copy edit'}</button>
        <button type="button" class="rounded bg-gray-800 px-2 py-1" onclick={() => protoEdit.resetAll()}>Reset all</button>
        <span class="ml-auto self-center text-gray-500">\ before/after</span>
      </div>
    </aside>
  </div>
</div>
