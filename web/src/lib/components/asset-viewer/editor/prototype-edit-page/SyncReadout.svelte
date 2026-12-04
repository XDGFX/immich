<script lang="ts">
  // PROTOTYPE, throwaway: "How do you pick a shoot and sync an edit?" (XDGFX/immich#10)
  // Dev readout of the sync state, collapsible, in the top-left corner.
  import { clip, edits, job, partsLabel, selection, shoot, syncUi } from './sync-state.svelte.ts';

  let { selected }: { selected?: number } = $props();
</script>

<div class="readout">
  <button type="button" class="head" onclick={() => (syncUi.readout = !syncUi.readout)}
    >sync state {syncUi.readout ? '▾' : '▸'}</button
  >
  {#if syncUi.readout}
    <dl>
      <dt>shoot</dt>
      <dd>
        {shoot.loading ? 'loading…' : `${shoot.assets.length} · ${shoot.label}`}{shoot.error ? ` · ${shoot.error}` : ''}
      </dd>
      <dt>selected</dt>
      <dd>{selected ?? selection.ids.size}</dd>
      <dt>parts</dt>
      <dd>{partsLabel(syncUi.parts)}</dd>
      <dt>job</dt>
      <dd>{job.status}{job.status === 'idle' ? '' : ` ${job.done}/${job.targets.length}`}</dd>
      <dt>auto sync</dt>
      <dd>{syncUi.autoSync ? 'on' : 'off'}</dd>
      <dt>clipboard</dt>
      <dd>{clip.board ? `${clip.board.label} from ${clip.board.from}` : 'empty'}</dd>
      <dt>edited</dt>
      <dd>{Object.keys(edits).length}{shoot.ratingsFaked ? ' · ratings faked' : ''}</dd>
    </dl>
  {/if}
</div>

<style>
  .readout {
    position: fixed;
    left: 8px;
    top: 54px;
    z-index: 1600;
    max-width: 300px;
    padding: 4px 8px;
    background: rgb(253 224 71 / 0.92);
    color: #000;
    font:
      11px/1.35 ui-monospace,
      monospace;
  }
  .head {
    font-weight: 600;
  }
  dl {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 0 8px;
    margin: 2px 0;
  }
  dt {
    opacity: 0.6;
  }
  dd {
    margin: 0;
    overflow-wrap: anywhere;
  }
</style>
