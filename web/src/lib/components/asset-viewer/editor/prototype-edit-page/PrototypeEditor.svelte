<script lang="ts">
  // PROTOTYPE, throwaway: "How do you pick a shoot and sync an edit?" (XDGFX/immich#10), round 3.
  // Sync variants over the darkroom layout; switch with ?variant=0|1|2|3|P or the floating
  // bar. Nothing is saved and nothing is synced on the server. Variant 0 is Immich's real
  // editor and does save. Earlier rounds stay reachable by URL (see VARIANTS).
  import type { AssetResponseDto } from '@immich/sdk';
  import { onDestroy, untrack } from 'svelte';
  import Studio from './Studio.svelte';
  import StudioPhone from './StudioPhone.svelte';
  import SyncCopy from './SyncCopy.svelte';
  import SyncFilmstrip from './SyncFilmstrip.svelte';
  import SyncPhone from './SyncPhone.svelte';
  import SyncReadout from './SyncReadout.svelte';
  import SyncSheet from './SyncSheet.svelte';
  import VariantB from './VariantB.svelte';
  import VariantP from './VariantP.svelte';
  import { protoEdit, protoUi } from './prototype-state.svelte.ts';
  import { DARKROOM_VARS, shoot, syncEscape, syncUi } from './sync-state.svelte.ts';

  // The look (XDGFX/immich#17): D/E/F/G/R on desktop, add P for the phone.
  import { LOOKS } from './looks.ts';
  const SYNC = new Set(['1', '2', '3', 'P']);

  let { asset, onClose }: { asset: AssetResponseDto; onClose: () => void } = $props();

  $effect(() => {
    const a = asset;
    untrack(() => void shoot.load(a));
  });

  onDestroy(() => {
    protoEdit.openUnedited();
    syncUi.sheet = false;
    syncUi.dialog = false;
    syncUi.copyDialog = false;
  });

  function onkeydown(e: KeyboardEvent) {
    if ((e.target as HTMLElement).closest('input[type=text], textarea, [contenteditable]')) {
      return;
    }
    const mod = e.metaKey || e.ctrlKey;
    const key = e.key.toLowerCase();
    if (mod && key === 'z') {
      e.preventDefault();
      if (e.shiftKey) {
        protoEdit.redo();
      } else {
        protoEdit.undo();
      }
    } else if (mod && e.shiftKey && key === 'c') {
      e.preventDefault();
      if (protoUi.variant === '2') {
        syncUi.copyDialog = true;
      } else {
        protoEdit.copy();
      }
    } else if (mod || e.altKey) {
      return;
    } else if (e.key === '\\' && !e.repeat) {
      protoEdit.showBefore = !protoEdit.showBefore;
    } else if (key === 'y') {
      protoEdit.compare = protoEdit.compare === 'side' ? 'single' : 'side';
    } else if (e.key === 'Tab') {
      e.preventDefault();
      protoEdit.panelsHidden = !protoEdit.panelsHidden;
    } else if (key === 'r') {
      protoEdit.mode = protoEdit.mode === 'crop' ? 'develop' : 'crop';
    } else if (key === 'k' || key === 'm') {
      protoEdit.mode = protoEdit.mode === 'mask' ? 'develop' : 'mask';
    } else if (e.key === 'Escape') {
      e.stopPropagation();
      if (!syncEscape() && protoEdit.escape()) {
        onClose();
      }
    }
  }
</script>

<svelte:window {onkeydown} />

<svelte:head>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link
    rel="stylesheet"
    href="https://fonts.googleapis.com/css2?family=Jost:wght@200;300;400&family=Alegreya+Sans+SC:wght@400;500&family=Barlow+Semi+Condensed:wght@300;400;500&family=Manrope:wght@400;500;600&display=swap"
  />
</svelte:head>

<div class="dark fixed inset-0 z-[1000] overflow-hidden" style={DARKROOM_VARS}>
  {#if protoUi.variant === '1'}
    <SyncFilmstrip {asset} {onClose} />
  {:else if protoUi.variant === '2'}
    <SyncCopy {asset} {onClose} />
  {:else if protoUi.variant === '3'}
    <SyncSheet {asset} {onClose} />
  {:else if protoUi.variant === 'P'}
    <SyncPhone {asset} {onClose} />
  {:else if protoUi.variant === 'B'}
    <VariantB {asset} {onClose} />
  {:else if protoUi.variant === 'P2'}
    <VariantP {asset} {onClose} />
  {:else if protoUi.variant in LOOKS}
    <Studio {asset} {onClose} look={LOOKS[protoUi.variant]} />
  {:else if protoUi.variant.endsWith('P') && protoUi.variant.slice(0, -1) in LOOKS}
    <StudioPhone {asset} {onClose} look={LOOKS[protoUi.variant.slice(0, -1)]} />
  {/if}
  {#if SYNC.has(protoUi.variant)}<SyncReadout />{/if}
</div>
