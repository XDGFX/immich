<script lang="ts">
  // PROTOTYPE, throwaway. Variant C, "Pipeline stack + inspector": a narrow tool rail and an
  // inspector on the left; on the right the edit shown as the engine's fixed-order stack
  // (lens → light → colour → masks → film → detail), with history under it.
  // Press / for a command palette that jumps to any control by name.
  import type { AssetResponseDto } from '@immich/sdk';
  import { tick } from 'svelte';
  import Photo from './Photo.svelte';
  import { FILMS, GROUPS, PRESETS, protoEdit } from './prototype-state.svelte.ts';
  import Slider from './Slider.svelte';

  let { asset, onClose }: { asset: AssetResponseDto; onClose: () => void } = $props();

  const RAIL = [
    { key: 'crop', icon: '⌗', label: 'Crop & lens' },
    { key: 'light', icon: '☀', label: 'Light' },
    { key: 'colour', icon: '◐', label: 'Colour' },
    { key: 'masks', icon: '◎', label: 'Masks' },
    { key: 'film', icon: '🎞', label: 'Film' },
    { key: 'detail', icon: '✣', label: 'Detail' },
    { key: 'presets', icon: '★', label: 'Presets' },
  ];
  let tool = $state('light');
  let sideBySide = $state(false);
  let palette = $state(false);
  let query = $state('');
  let paletteInput = $state<HTMLInputElement>();
  let focusKey = $state<string | null>(null);

  const group = $derived(GROUPS.find((g) => g.key === tool));
  const all = GROUPS.flatMap((g) => g.controls.map((c) => ({ ...c, group: g.key, groupLabel: g.label })));
  const matches = $derived(all.filter((c) => `${c.label} ${c.groupLabel}`.toLowerCase().includes(query.toLowerCase())).slice(0, 8));

  async function onkeydown(e: KeyboardEvent) {
    if (e.key === '/' && !(e.target as HTMLElement).closest('input[type=text]')) {
      e.preventDefault();
      palette = true;
      query = '';
      await tick();
      paletteInput?.focus();
    } else if (e.key === 'Escape' && palette) {
      e.stopImmediatePropagation();
      palette = false;
    }
  }

  function pick(c: (typeof all)[number]) {
    tool = c.group;
    focusKey = c.key;
    palette = false;
  }
</script>

<svelte:window onkeydowncapture={onkeydown} />

<div class="flex h-full">
  <nav class="flex w-14 flex-col items-center gap-1 border-r border-gray-800 py-3">
    <button type="button" class="mb-3 rounded p-2 hover:bg-gray-800" onclick={onClose} title="Close">✕</button>
    {#each RAIL as r (r.key)}
      <button type="button" class={['w-11 rounded py-2 text-lg', tool === r.key ? 'bg-gray-700' : 'hover:bg-gray-800']} title={r.label} onclick={() => (tool = r.key)}>
        {r.icon}<span class="block text-[9px] text-gray-400">{r.label.split(' ')[0]}</span>
      </button>
    {/each}
  </nav>

  <aside class="w-72 overflow-y-auto border-r border-gray-800 p-4 text-sm">
    <h2 class="mb-3 text-base font-medium">{RAIL.find((r) => r.key === tool)?.label}</h2>
    {#if tool === 'film'}
      <div class="mb-3 grid grid-cols-2 gap-1">
        {#each FILMS as f (f)}
          <button type="button" class={['rounded px-2 py-1.5 text-left text-xs', protoEdit.current.film === f ? 'bg-immich-dark-primary text-black' : 'bg-gray-800']} onclick={() => protoEdit.setFilm(f)}>{f}</button>
        {/each}
      </div>
    {/if}
    {#if tool === 'presets'}
      {#each PRESETS as p (p.name)}
        <button type="button" class="block w-full rounded px-2 py-1.5 text-left hover:bg-gray-800" onclick={() => protoEdit.applyPreset(p.name)}>{p.name} <span class="text-xs text-gray-500">{p.group}</span></button>
      {/each}
    {:else if tool === 'masks'}
      <p class="mb-2 text-xs text-gray-400">Masks sit in the stack before the film. Pick a tool, then paint or drag on the photo.</p>
      <div class="flex gap-1 text-xs">
        <button type="button" class="rounded bg-gray-800 px-2 py-1" onclick={() => protoEdit.addMask('Brush')}>Brush (K)</button>
        <button type="button" class="rounded bg-gray-800 px-2 py-1" onclick={() => protoEdit.addMask('Linear gradient')}>Linear (M)</button>
        <button type="button" class="rounded bg-gray-800 px-2 py-1" onclick={() => protoEdit.addMask('Radial gradient')}>Radial (⇧M)</button>
      </div>
    {:else if group}
      {#each group.controls as c (c.key)}
        <div class={[focusKey === c.key && 'rounded bg-immich-dark-primary/20 px-1']}><Slider control={c} /></div>
      {/each}
    {/if}
    <p class="mt-6 text-xs text-gray-500">/ find any control · \ before/after · ⌘Z undo</p>
  </aside>

  <main class="flex min-w-0 flex-1 flex-col">
    <header class="flex h-11 items-center gap-2 px-3 text-sm">
      <span class="truncate text-gray-400">{asset.originalFileName}</span>
      <div class="flex-1"></div>
      <label class="flex items-center gap-1 text-xs"><input type="checkbox" bind:checked={sideBySide} /> Side by side</label>
      <button type="button" class="rounded-full bg-immich-dark-primary px-4 py-1 text-black" onclick={onClose}>Save</button>
    </header>
    <div class="min-h-0 flex-1 p-4"><Photo {asset} mode={sideBySide ? 'side' : 'single'} /></div>
  </main>

  <aside class="flex w-64 flex-col border-l border-gray-800 text-sm">
    <h3 class="px-3 pt-3 pb-1 text-xs tracking-wide text-gray-400 uppercase">Edit stack (render order)</h3>
    <ol class="px-2">
      {#each RAIL.filter((r) => r.key !== 'presets') as r, i (r.key)}
        {@const g = GROUPS.find((x) => x.key === r.key)}
        {@const n = g ? protoEdit.changedCount(g) : 0}
        <li>
          <button type="button" class={['flex w-full items-center gap-2 rounded px-2 py-1.5 text-left', tool === r.key ? 'bg-gray-800' : 'hover:bg-gray-900']} onclick={() => (tool = r.key)}>
            <span class="w-4 text-xs text-gray-500">{i + 1}</span>
            <span class={[!n && r.key !== 'masks' && r.key !== 'film' && 'text-gray-500']}>{r.label}</span>
            <span class="ml-auto text-xs text-gray-400">
              {#if r.key === 'film'}{protoEdit.current.film}{:else if r.key === 'masks'}{protoEdit.current.masks.length || ''}{:else if n}{n} changed{/if}
            </span>
          </button>
          {#if r.key === 'masks'}
            {#each protoEdit.current.masks as m (m.id)}
              <div class="ml-8 flex items-center gap-2 py-0.5 text-xs">
                <span>{m.name}</span>
                <input type="range" min="-3" max="3" step="0.1" bind:value={m.exposure} class="w-16" title="Exposure" />
                <button type="button" onclick={() => protoEdit.removeMask(m.id)}>✕</button>
              </div>
            {/each}
          {/if}
        </li>
      {/each}
    </ol>
    <h3 class="mt-4 px-3 pb-1 text-xs tracking-wide text-gray-400 uppercase">History</h3>
    <div class="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
      {#each protoEdit.history as h, i (i)}
        <button type="button" class={['block w-full truncate rounded px-2 py-0.5 text-left text-xs', i === protoEdit.cursor ? 'bg-gray-700' : 'hover:bg-gray-800', i > protoEdit.cursor && 'opacity-40']} onclick={() => protoEdit.jump(i)}>{h.label}</button>
      {/each}
    </div>
    <div class="border-t border-gray-800 p-2 text-xs">
      <button type="button" class="rounded bg-gray-800 px-2 py-1" onclick={() => protoEdit.copy()}>{protoEdit.copied ? 'Copied ✓' : 'Copy edit (⇧⌘C)'}</button>
    </div>
  </aside>
</div>

{#if palette}
  <div class="fixed inset-0 z-[1500] flex items-start justify-center bg-black/50 pt-32" role="presentation" onclick={() => (palette = false)}>
    <div class="w-96 rounded-xl bg-gray-900 p-2 shadow-2xl" role="presentation" onclick={(e) => e.stopPropagation()}>
      <input
        bind:this={paletteInput}
        bind:value={query}
        type="text"
        placeholder="Jump to a control… (e.g. shad, temp, grain)"
        class="w-full rounded bg-gray-800 px-3 py-2 text-sm outline-none"
        onkeydown={(e) => e.key === 'Enter' && matches[0] && pick(matches[0])} />
      {#each matches as c (c.key)}
        <button type="button" class="flex w-full justify-between rounded px-3 py-1.5 text-left text-sm hover:bg-gray-800" onclick={() => pick(c)}>
          <span>{c.label}</span><span class="text-xs text-gray-500">{c.groupLabel}</span>
        </button>
      {/each}
    </div>
  </div>
{/if}
