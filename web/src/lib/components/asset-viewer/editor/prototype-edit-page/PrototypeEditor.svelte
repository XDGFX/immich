<script lang="ts">
  // PROTOTYPE, throwaway: "What does the edit page look like?" (XDGFX/immich#9).
  // Three layouts of the editor over the real asset viewer, switchable with ?variant=0|A|B|C.
  // Nothing is saved: Save just closes. Variant 0 is Immich's real editor and does save.
  import type { AssetResponseDto } from '@immich/sdk';
  import { onDestroy } from 'svelte';
  import { protoEdit, protoUi } from './prototype-state.svelte.ts';
  import VariantA from './VariantA.svelte';
  import VariantB from './VariantB.svelte';
  import VariantC from './VariantC.svelte';

  let { asset, onClose }: { asset: AssetResponseDto; onClose: () => void } = $props();

  onDestroy(() => protoEdit.resetSession());

  function onkeydown(e: KeyboardEvent) {
    if ((e.target as HTMLElement).closest('input[type=text], textarea, [contenteditable]')) {
      return;
    }
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) {
        protoEdit.redo();
      } else {
        protoEdit.undo();
      }
    } else if (mod && e.shiftKey && e.key.toLowerCase() === 'c') {
      e.preventDefault();
      protoEdit.copy();
    } else if (e.key === '\\' && !e.repeat) {
      protoEdit.showBefore = !protoEdit.showBefore;
    } else if (e.key === 'Escape') {
      e.stopPropagation();
      onClose();
    }
  }
</script>

<svelte:window {onkeydown} />

<div class="dark fixed inset-0 z-[1000] bg-immich-dark-bg text-immich-dark-fg">
  {#if protoUi.variant === 'A'}
    <VariantA {asset} {onClose} />
  {:else if protoUi.variant === 'B'}
    <VariantB {asset} {onClose} />
  {:else if protoUi.variant === 'C'}
    <VariantC {asset} {onClose} />
  {/if}
</div>
