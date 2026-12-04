<script lang="ts">
  // PROTOTYPE, throwaway: "How do you pick a shoot and sync an edit?" (XDGFX/immich#10)
  // Variant 2's "Paste edit" in the timeline's multi-select bar; only with a full clipboard.
  import { protoUi } from '#lib/components/asset-viewer/editor/prototype-edit-page/prototype-state.svelte.ts';
  import { clip, syncUi } from '#lib/components/asset-viewer/editor/prototype-edit-page/sync-state.svelte.ts';
  import { assetMultiSelectManager } from '#lib/managers/asset-multi-select-manager.svelte.ts';
  import { Button } from '@immich/ui';
  import { mdiContentPaste } from '@mdi/js';

  function open() {
    syncUi.pasteTargets = assetMultiSelectManager.assets.filter((a) => a.isImage).map((a) => a.id);
    syncUi.pasteSheet = true;
  }
</script>

{#if protoUi.variant === '2' && clip.board}
  <Button leadingIcon={mdiContentPaste} size="medium" color="secondary" variant="ghost" onclick={open}
    >Paste edit</Button
  >
{/if}
