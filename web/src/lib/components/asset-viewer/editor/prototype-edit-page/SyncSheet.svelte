<script lang="ts">
  // PROTOTYPE, throwaway: "How do you pick a shoot and sync an edit?" (XDGFX/immich#10)
  // Variant 3, "Shoot sheet": G swaps the photo for a contact sheet of the whole shoot,
  // the open photo pinned as the source. Parts are chips along the top; selected frames
  // preview the synced look before anything is applied. E or Esc goes back to the photo.
  import type { AssetResponseDto } from '@immich/sdk';
  import ShootTile from './ShootTile.svelte';
  import SyncStatus from './SyncStatus.svelte';
  import VariantB from './VariantB.svelte';
  import { protoEdit } from './prototype-state.svelte.ts';
  import {
    PART_TREE,
    PICKS,
    alreadyEditedLine,
    edits,
    job,
    matches,
    merge,
    nodeState,
    selection,
    setNode,
    shoot,
    syncUi,
    type Pick,
  } from './sync-state.svelte.ts';

  let { asset, onClose }: { asset: AssetResponseDto; onClose: () => void } = $props();

  let pick = $state<Pick>('all');
  const shown = $derived([
    ...shoot.assets.filter((a) => a.id === shoot.sourceId),
    ...shoot.targets.filter((a) => matches(a, pick)),
  ]);
  const targets = $derived(selection.targets);

  function preview(id: string) {
    if (id === shoot.sourceId || !selection.ids.has(id) || job.tileState(id)) {
      return undefined;
    }
    return protoEdit.filter(merge(protoEdit.current, edits[id], syncUi.parts), false);
  }

  function sync() {
    job.start(targets, protoEdit.current, syncUi.parts);
  }

  function onkeydown(e: KeyboardEvent) {
    if (e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement).closest('input[type=text], textarea')) {
      return;
    }
    const key = e.key.toLowerCase();
    if (key === 'g') {
      syncUi.sheet = true;
    } else if (key === 'e') {
      syncUi.sheet = false;
    }
  }

  // Drag a lasso across empty space in the sheet; ⌘ or ⇧ adds to the selection.
  let grid = $state<HTMLDivElement>();
  let lasso = $state<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  let base = new Set<string>();

  function down(e: PointerEvent) {
    if ((e.target as HTMLElement).closest('.tile') || !grid) {
      return;
    }
    base = e.metaKey || e.ctrlKey || e.shiftKey ? new Set(selection.ids) : new Set([shoot.sourceId]);
    lasso = { x0: e.clientX, y0: e.clientY, x1: e.clientX, y1: e.clientY };
    grid.setPointerCapture(e.pointerId);
  }

  function move(e: PointerEvent) {
    if (!lasso || !grid) {
      return;
    }
    lasso.x1 = e.clientX;
    lasso.y1 = e.clientY;
    const [l, r] = [Math.min(lasso.x0, lasso.x1), Math.max(lasso.x0, lasso.x1)];
    const [t, b] = [Math.min(lasso.y0, lasso.y1), Math.max(lasso.y0, lasso.y1)];
    selection.ids.clear();
    for (const id of base) {
      selection.ids.add(id);
    }
    for (const el of grid.querySelectorAll<HTMLElement>('[data-id]')) {
      const box = el.getBoundingClientRect();
      if (box.right > l && box.left < r && box.bottom > t && box.top < b) {
        selection.ids.add(el.dataset.id!);
      }
    }
  }
</script>

<svelte:window {onkeydown} />

{#snippet open()}
  <button type="button" class={['sheet-btn', syncUi.sheet && 'on']} onclick={() => (syncUi.sheet = !syncUi.sheet)}>
    {syncUi.sheet ? 'back to photo' : 'shoot sheet'} <kbd>{syncUi.sheet ? 'E' : 'G'}</kbd>
  </button>
{/snippet}

{#snippet strip()}
  {#if !syncUi.sheet}
    <div class="slim">
      <span class="shoot"
        >{shoot.loading ? 'finding the shoot…' : `${shoot.label} · ${shoot.assets.length} photos`}</span
      >
      <button type="button" class="link" onclick={() => (syncUi.sheet = true)}
        >open the shoot sheet to sync this edit <kbd>G</kbd></button
      >
    </div>
  {/if}
{/snippet}

{#snippet sheet()}
  <div class="sheet">
    <div class="rail">
      <span class="label">sync</span>
      {#each PART_TREE as node (node.key)}
        {@const s = nodeState(syncUi.parts, node)}
        <button
          type="button"
          class={['chip', s]}
          aria-pressed={s !== 'none'}
          onclick={() => setNode(syncUi.parts, node, s !== 'all')}
        >
          {node.key === 'crop' ? 'Crop' : node.label}
        </button>
      {/each}
    </div>
    <div class="rail">
      <span class="label">show</span>
      {#each PICKS as p (p.key)}
        <button type="button" class={['chip', pick === p.key && 'all']} onclick={() => (pick = p.key)}>{p.label}</button
        >
      {/each}
      <button type="button" class="link" onclick={() => selection.add(shown)}>select shown</button>
      <button type="button" class="link" onclick={() => selection.set(shown.slice(0, 1))}>select none</button>
      <span class="spacer"></span>
      <span class="hint"
        >{targets.length ? alreadyEditedLine(targets) : 'click, ⇧-click or drag across photos to pick targets'}</span
      >
      <button type="button" class="go" disabled={targets.length === 0 || job.status === 'running'} onclick={sync}
        >sync to {targets.length}</button
      >
    </div>
    <div
      class="grid"
      bind:this={grid}
      role="presentation"
      onpointerdown={down}
      onpointermove={move}
      onpointerup={() => (lasso = null)}
      onpointercancel={() => (lasso = null)}
    >
      {#each shown as a (a.id)}
        <ShootTile
          asset={a}
          width="100%"
          height="auto"
          selected={selection.ids.has(a.id)}
          preview={preview(a.id)}
          onclick={(e) => a.id !== shoot.sourceId && selection.click(a.id, e, shown, true)}
        />
      {/each}
    </div>
    {#if lasso}
      <div
        class="lasso"
        style:left={`${Math.min(lasso.x0, lasso.x1)}px`}
        style:top={`${Math.min(lasso.y0, lasso.y1)}px`}
        style:width={`${Math.abs(lasso.x1 - lasso.x0)}px`}
        style:height={`${Math.abs(lasso.y1 - lasso.y0)}px`}
      ></div>
    {/if}
  </div>
{/snippet}

<VariantB {asset} {onClose} topActions={open} {strip} centre={syncUi.sheet ? sheet : undefined} />
<SyncStatus />

<style>
  .sheet-btn {
    padding: 0 10px;
    border: 1px solid var(--line);
    font-size: 14px;
  }
  .sheet-btn.on {
    border-color: var(--safe);
  }
  kbd {
    font-family: 'Barlow Semi Condensed', sans-serif;
    font-size: 11px;
    color: var(--muted);
  }
  .slim {
    display: flex;
    align-items: center;
    gap: 16px;
    padding: 6px 16px;
    background: #120f0c;
    border-top: 1px solid var(--line);
    font-size: 13px;
  }
  .shoot {
    color: #b8862e;
  }
  .link {
    font-family: 'Alegreya Sans SC', sans-serif;
    font-size: 14px;
    color: var(--muted);
  }
  .link:hover {
    color: var(--ink);
  }
  .sheet {
    display: flex;
    flex-direction: column;
    gap: 8px;
    height: 100%;
    margin: -10px -8px;
  }
  .rail {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }
  .label {
    width: 40px;
    font-family: 'Alegreya Sans SC', sans-serif;
    color: var(--muted);
  }
  .chip {
    padding: 0 10px;
    border: 1px solid var(--line);
    font-family: 'Alegreya Sans SC', sans-serif;
    font-size: 14px;
    color: var(--muted);
  }
  .chip.all {
    border-color: var(--safe);
    color: var(--ink);
    background: rgb(192 57 43 / 0.18);
  }
  .chip.some {
    border-color: var(--safe);
    border-style: dashed;
    color: var(--ink);
  }
  .spacer {
    flex: 1;
  }
  .hint {
    font-size: 13px;
    color: var(--muted);
  }
  .go {
    padding: 1px 16px;
    background: var(--ink);
    color: var(--bench);
    font-family: 'Alegreya Sans SC', sans-serif;
    font-size: 16px;
  }
  .go:disabled {
    opacity: 0.35;
  }
  .grid {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
    align-content: start;
    gap: 8px;
    padding: 4px;
    user-select: none;
  }
  .grid :global(.tile) {
    aspect-ratio: 3 / 2;
  }
  .lasso {
    position: fixed;
    z-index: 20;
    border: 1px solid var(--ink);
    background: rgb(239 230 216 / 0.08);
    pointer-events: none;
  }
</style>
