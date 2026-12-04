<script lang="ts">
  // PROTOTYPE, throwaway: "What does the edit page look like?" (XDGFX/immich#9), round 2.
  // One agreed structure in three visual directions plus a phone layout, over the real
  // asset viewer; switch with ?variant=0|A|B|C|P. Nothing is saved: Save just closes.
  // Variant 0 is Immich's real editor and does save.
  import type { AssetResponseDto } from '@immich/sdk';
  import { onDestroy } from 'svelte';
  import Studio from './Studio.svelte';
  import StudioPhone from './StudioPhone.svelte';
  import VariantA from './VariantA.svelte';
  import VariantB from './VariantB.svelte';
  import VariantC from './VariantC.svelte';
  import VariantP from './VariantP.svelte';
  // The look (XDGFX/immich#17): D/E/F/G/R on desktop, add P for the phone (DP, GP, RP…).
  import { LOOKS } from './looks.ts';
  import { maskState, OVERLAY_COLOURS } from './mask-state.svelte.ts';
  import { protoEdit, protoUi } from './prototype-state.svelte.ts';

  let { asset, onClose }: { asset: AssetResponseDto; onClose: () => void } = $props();

  onDestroy(() => protoEdit.openUnedited());

  function onkeydown(e: KeyboardEvent) {
    if ((e.target as HTMLElement).closest('input[type=text], textarea, [contenteditable]')) {
      return;
    }
    const mod = e.metaKey || e.ctrlKey;
    const key = e.key.toLowerCase();
    const masking = protoEdit.mode === 'mask';
    // Masks (#22): K brush, E eraser, M linear, ⇧M radial, N new mask, O overlay (⇧O colour),
    // H pins, [ ] brush size (⇧ feather), Delete removes the selected component.
    if (!mod && !e.altKey && (key === 'k' || key === 'm' || (masking && key === 'e'))) {
      protoEdit.mode = 'mask';
      if (key === 'm') maskState.pick(e.shiftKey ? 'radial' : 'linear');
      else maskState.pick('brush', key === 'e' ? 'erase' : 'paint');
      return;
    }
    if (masking && mod && key === 'z') {
      e.preventDefault();
      if (e.shiftKey) maskState.redo();
      else maskState.undo();
      return;
    }
    if (masking && !mod && !e.altKey) {
      const s = maskState.settings;
      if (key === 'o') {
        if (e.shiftKey) maskState.overlayColour = (maskState.overlayColour + 1) % OVERLAY_COLOURS.length;
        else maskState.showOverlay = !maskState.showOverlay;
        return;
      } else if (key === 'n') {
        maskState.newMask();
        return;
      } else if (key === 'h') {
        maskState.pins = !maskState.pins;
        return;
      } else if (e.code === 'BracketLeft' || e.code === 'BracketRight') {
        const d = e.code === 'BracketRight' ? 1 : -1;
        if (e.shiftKey) s.feather = Math.min(100, Math.max(0, s.feather + d * 10));
        else s.size = Math.min(100, Math.max(1, s.size + d * 5));
        return;
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && maskState.comp) {
        maskState.deleteComp(maskState.comp.id);
        return;
      } else if (e.key === 'Escape' && maskState.tool) {
        e.stopPropagation();
        maskState.disarm();
        return;
      }
    }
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
    href="https://fonts.googleapis.com/css2?family=Jost:wght@200;300;400&family=Alegreya+Sans+SC:wght@400;500&family=Barlow+Semi+Condensed:wght@300;400;500&family=Manrope:wght@400;500;600&display=swap"
  />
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
