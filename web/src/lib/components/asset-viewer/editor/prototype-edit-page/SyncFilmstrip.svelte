<script lang="ts">
  // PROTOTYPE, throwaway: "How do you pick a shoot and sync an edit?" (XDGFX/immich#10)
  // Variant 1, "Filmstrip": Lightroom Classic's Develop module. The filmstrip is the real
  // shoot; select frames in it (click, ⌘-click, ⇧-click, ⌘A, or the select menu), then
  // Sync… (⇧⌘S) picks the parts. Auto sync sends each change to the selection as you make it.
  import type { AssetResponseDto } from '@immich/sdk';
  import { untrack } from 'svelte';
  import ShootTile from './ShootTile.svelte';
  import SyncDialog from './SyncDialog.svelte';
  import SyncStatus from './SyncStatus.svelte';
  import VariantB from './VariantB.svelte';
  import { protoEdit } from './prototype-state.svelte.ts';
  import {
    PICKS,
    alreadyEditedLine,
    edits,
    job,
    matches,
    merge,
    selection,
    shoot,
    syncUi,
    type Pick,
  } from './sync-state.svelte.ts';

  let { asset, onClose }: { asset: AssetResponseDto; onClose: () => void } = $props();

  let menu = $state(false);
  const targets = $derived(selection.targets);

  // Auto sync: every change to the edit goes to the selected targets straight away.
  $effect(() => {
    if (!syncUi.autoSync) {
      return;
    }
    const snap = $state.snapshot(protoEdit.current);
    untrack(() => {
      for (const id of selection.targets) {
        edits[id] = merge(snap, edits[id], syncUi.parts);
      }
    });
  });

  function pick(p: Pick) {
    selection.set(shoot.assets.filter((a) => matches(a, p)));
    menu = false;
  }

  function onkeydown(e: KeyboardEvent) {
    const mod = e.metaKey || e.ctrlKey;
    if ((e.target as HTMLElement).closest('input[type=text], textarea')) {
      return;
    }
    if (mod && !e.shiftKey && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      selection.set(shoot.assets);
    } else if (mod && e.shiftKey && e.key.toLowerCase() === 's') {
      e.preventDefault();
      if (targets.length > 0) {
        syncUi.dialog = true;
      }
    }
  }
</script>

<svelte:window {onkeydown} />

{#snippet strip()}
  <div class="sstrip">
    <div class="bar">
      <span class="shoot"
        >{shoot.loading ? 'finding the shoot…' : `${shoot.label} · ${shoot.assets.length} photos`}</span
      >
      <span class="count">{selection.ids.size} selected</span>
      <div class="menu-wrap">
        <button type="button" class="link" onclick={() => (menu = !menu)} aria-expanded={menu}>select ▾</button>
        {#if menu}
          <div class="menu">
            {#each PICKS as p (p.key)}
              <button type="button" onclick={() => pick(p.key)}>{p.label}{p.key === 'all' ? ' ⌘A' : ''}</button>
            {/each}
            <button type="button" onclick={() => ((menu = false), selection.set([asset]))}>just this one</button>
          </div>
        {/if}
      </div>
      <span class="spacer"></span>
      {#if syncUi.autoSync}<span class="count">changes go to {targets.length} more as you make them</span>{/if}
      <label class="auto" title="Edits apply to every selected photo as you go">
        <input type="checkbox" bind:checked={syncUi.autoSync} /> auto sync
      </label>
      <button
        type="button"
        class="sync"
        disabled={targets.length === 0 || syncUi.autoSync || job.status === 'running'}
        onclick={() => (syncUi.dialog = true)}
      >
        sync… <kbd>⇧⌘S</kbd>
      </button>
    </div>
    <div class="frames">
      {#each shoot.assets as a (a.id)}
        <ShootTile
          asset={a}
          selected={selection.ids.has(a.id)}
          active={selection.active === a.id}
          onclick={(e) => selection.click(a.id, e, shoot.assets)}
        />
      {/each}
    </div>
  </div>
{/snippet}

<VariantB {asset} {onClose} {strip} />

{#if syncUi.dialog}
  <SyncDialog
    title="Synchronise settings"
    intro={`From ${shoot.sourceName} to ${targets.length} selected ${targets.length === 1 ? 'photo' : 'photos'}.`}
    parts={syncUi.parts}
    editedLine={alreadyEditedLine(targets)}
    confirm={`sync ${targets.length}`}
    onCancel={() => (syncUi.dialog = false)}
    onConfirm={() => {
      job.start(targets, protoEdit.current, syncUi.parts);
      syncUi.dialog = false;
    }}
  />
{/if}
<SyncStatus />

<style>
  .sstrip {
    background: #120f0c;
    border-top: 1px solid var(--line);
  }
  .bar {
    display: flex;
    align-items: center;
    gap: 14px;
    height: 30px;
    padding: 0 14px;
    font-size: 13px;
  }
  .shoot {
    color: #b8862e;
  }
  .count {
    color: var(--muted);
  }
  .spacer {
    flex: 1;
  }
  .link {
    font-family: 'Alegreya Sans SC', sans-serif;
    font-size: 14px;
    color: var(--muted);
  }
  .link:hover {
    color: var(--ink);
  }
  .menu-wrap {
    position: relative;
  }
  .menu {
    position: absolute;
    bottom: 24px;
    left: 0;
    z-index: 10;
    display: flex;
    flex-direction: column;
    min-width: 140px;
    padding: 4px 0;
    background: var(--bench);
    border: 1px solid var(--line);
    font-family: 'Alegreya Sans SC', sans-serif;
  }
  .menu button {
    padding: 2px 12px;
    text-align: left;
  }
  .menu button:hover {
    background: var(--line);
  }
  .auto {
    display: flex;
    align-items: center;
    gap: 5px;
    font-family: 'Alegreya Sans SC', sans-serif;
    font-size: 14px;
  }
  .auto input {
    accent-color: var(--safe);
  }
  .sync {
    padding: 0 12px;
    background: var(--ink);
    color: var(--bench);
    font-family: 'Alegreya Sans SC', sans-serif;
    font-size: 14px;
  }
  .sync:disabled {
    opacity: 0.35;
  }
  .sync kbd {
    font-size: 11px;
    opacity: 0.7;
  }
  .frames {
    display: flex;
    gap: 6px;
    padding: 6px 14px 10px;
    overflow-x: auto;
    scrollbar-width: thin;
  }
</style>
