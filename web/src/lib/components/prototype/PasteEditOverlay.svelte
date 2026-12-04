<script lang="ts">
  // PROTOTYPE, throwaway: "How do you pick a shoot and sync an edit?" (XDGFX/immich#10)
  // Variant 2 on the timeline: the paste confirm sheet, then the job running in the
  // background while the timeline stays usable. Nothing reaches the server.
  import SyncDialog from '#lib/components/asset-viewer/editor/prototype-edit-page/SyncDialog.svelte';
  import SyncReadout from '#lib/components/asset-viewer/editor/prototype-edit-page/SyncReadout.svelte';
  import SyncStatus from '#lib/components/asset-viewer/editor/prototype-edit-page/SyncStatus.svelte';
  import { protoUi } from '#lib/components/asset-viewer/editor/prototype-edit-page/prototype-state.svelte.ts';
  import {
    DARKROOM_VARS,
    alreadyEditedLine,
    clip,
    job,
    syncUi,
  } from '#lib/components/asset-viewer/editor/prototype-edit-page/sync-state.svelte.ts';
  import { assetMultiSelectManager } from '#lib/managers/asset-multi-select-manager.svelte.ts';
  import { assetViewerManager } from '#lib/managers/asset-viewer-manager.svelte.ts';

  const n = $derived(syncUi.pasteTargets.length);

  function paste() {
    if (clip.board) {
      job.start(syncUi.pasteTargets, clip.board.snap, clip.board.parts);
    }
    syncUi.pasteSheet = false;
    assetMultiSelectManager.clear();
  }
</script>

{#if protoUi.variant === '2' && import.meta.env.DEV && !assetViewerManager.isViewing}
  <div style={DARKROOM_VARS}>
    {#if syncUi.pasteSheet && clip.board}
      <SyncDialog
        title={`Paste edit onto ${n} ${n === 1 ? 'photo' : 'photos'}`}
        intro={`From ${clip.board.from}. Runs in the background; you can keep browsing.`}
        fixedParts={clip.board.label}
        editedLine={alreadyEditedLine(syncUi.pasteTargets)}
        confirm={`paste to ${n}`}
        onCancel={() => (syncUi.pasteSheet = false)}
        onConfirm={paste}
      />
    {/if}
    <SyncStatus />
    <SyncReadout selected={assetMultiSelectManager.assets.length} />
  </div>
{/if}
