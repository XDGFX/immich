<script lang="ts">
  // PROTOTYPE, throwaway: "What does the edit page look like?" (XDGFX/immich#9), round 2.
  // One agreed structure in three visual directions plus a phone layout, over the real
  // asset viewer; switch with ?variant=0|A|B|C|P. Nothing is saved: Save just closes.
  // Variant 0 is Immich's real editor and does save.
  import type { AssetResponseDto } from '@immich/sdk';
  import { onDestroy } from 'svelte';
  import { protoEdit, protoUi } from './prototype-state.svelte.ts';
  import VariantA from './VariantA.svelte';
  import VariantB from './VariantB.svelte';
  import VariantC from './VariantC.svelte';
  import VariantP from './VariantP.svelte';
  import Studio from './Studio.svelte';
  import StudioPhone from './StudioPhone.svelte';
  import type { Look } from './prototype-state.svelte.ts';

  // Round 3 (XDGFX/immich#17): D/E/F on desktop, DP/EP/FP on the phone.
  const LOOKS: Record<string, Look> = { D: 'print', E: 'instrument', F: 'gallery' };

  let { asset, onClose }: { asset: AssetResponseDto; onClose: () => void } = $props();

  onDestroy(() => protoEdit.openUnedited());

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
      protoEdit.copy();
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
      if (protoEdit.escape()) {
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
    href="https://fonts.googleapis.com/css2?family=Jost:wght@200;300;400&family=Alegreya+Sans+SC:wght@400;500&family=Barlow+Semi+Condensed:wght@300;400;500&family=Manrope:wght@400;500;600&display=swap" />
</svelte:head>

<div class="dark fixed inset-0 z-[1000] overflow-hidden">
  {#if protoUi.variant === 'A'}
    <VariantA {asset} {onClose} />
  {:else if protoUi.variant === 'B'}
    <VariantB {asset} {onClose} />
  {:else if protoUi.variant === 'C'}
    <VariantC {asset} {onClose} />
  {:else if protoUi.variant === 'P'}
    <VariantP {asset} {onClose} />
  {:else if protoUi.variant in LOOKS}
    <Studio {asset} {onClose} look={LOOKS[protoUi.variant]} />
  {:else if protoUi.variant.endsWith('P') && protoUi.variant.slice(0, -1) in LOOKS}
    <StudioPhone {asset} {onClose} look={LOOKS[protoUi.variant.slice(0, -1)]} />
  {/if}
</div>
