<script lang="ts">
  // PROTOTYPE, throwaway: "How do you pick a shoot and sync an edit?" (XDGFX/immich#10)
  // Variant 2, "Copy, then paste in the timeline": Immich-native. The editor only copies
  // (⇧⌘C opens the parts picker and fills a clipboard). Selecting the shoot happens in
  // Immich's own timeline, where "Paste edit" joins the multi-select action bar.
  import type { AssetResponseDto } from '@immich/sdk';
  import SyncDialog from './SyncDialog.svelte';
  import SyncStatus from './SyncStatus.svelte';
  import VariantB from './VariantB.svelte';
  import { clip, copyToClipboard, shoot, syncUi } from './sync-state.svelte.ts';

  let { asset, onClose }: { asset: AssetResponseDto; onClose: () => void } = $props();
</script>

{#snippet chip()}
  {#if clip.board}
    <span class="chip" title="The clipboard survives closing the editor">
      copied: {clip.board.label} from {clip.board.from}
      <button type="button" onclick={() => (clip.board = null)} aria-label="Empty the clipboard">✕</button>
    </span>
  {/if}
{/snippet}

{#snippet foot()}
  <div class="foot">
    <button type="button" class="copy" onclick={() => (syncUi.copyDialog = true)}>copy edit… <kbd>⇧⌘C</kbd></button>
    {#if clip.board}
      <p class="next">
        Now close the editor, select photos in the timeline (the tick by a day's date selects the whole day), and choose <b
          >paste edit</b
        >.
      </p>
    {/if}
  </div>
{/snippet}

<VariantB {asset} {onClose} topActions={chip} {foot} />

{#if syncUi.copyDialog}
  <SyncDialog
    title="Copy edit"
    intro={`Copy parts of ${shoot.sourceName}'s edit, to paste onto photos in the timeline.`}
    parts={syncUi.parts}
    confirm="copy"
    onCancel={() => (syncUi.copyDialog = false)}
    onConfirm={() => {
      copyToClipboard(syncUi.parts);
      syncUi.copyDialog = false;
    }}
  />
{/if}
<SyncStatus />

<style>
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    max-width: 420px;
    padding: 0 4px 0 10px;
    border: 1px solid var(--safe);
    font-family: 'Barlow Semi Condensed', sans-serif;
    font-size: 13px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .chip button {
    color: var(--muted);
  }
  .foot {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .copy {
    align-self: flex-start;
    padding: 1px 12px;
    background: var(--ink);
    color: var(--bench);
    font-family: 'Alegreya Sans SC', sans-serif;
    font-size: 15px;
  }
  .copy kbd {
    font-size: 11px;
    opacity: 0.7;
  }
  .next {
    margin: 0;
    font-size: 13px;
    color: var(--muted);
  }
  .next b {
    color: var(--ink);
    font-weight: 500;
  }
</style>
