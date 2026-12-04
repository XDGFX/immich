<script lang="ts">
  // PROTOTYPE, throwaway (XDGFX/immich#21), variant A: the original's edits as rows in the left
  // column, like Lightroom's snapshots. Click a row to make it current.
  import { CURRENT_PROCESS, edits } from './edits-state.svelte.ts';
</script>

<h3 class="section">Edits</h3>
<ol class="edits">
  {#each edits.entries as e (e.id)}
    <li>
      <button type="button" class="row" class:on={e.id === edits.currentId} onclick={() => edits.choose(e.id)}>
        <span class="dot" aria-hidden="true"></span>
        <span class="name">{e.name}</span>
        {#if e.process !== null}
          <span
            class="pv"
            class:old={e.process < CURRENT_PROCESS}
            title={e.process < CURRENT_PROCESS
              ? `Made on process ${e.process}; current is ${CURRENT_PROCESS}`
              : `Process ${e.process}`}>P{e.process}</span
          >
        {/if}
        <span class="when">{e.when}</span>
      </button>
    </li>
  {/each}
</ol>

<style>
  .section {
    margin: 0 0 8px;
    font-family: var(--head);
    font-size: var(--title-size);
    font-weight: var(--title-weight);
  }
  .edits {
    margin: 0 0 22px;
    padding: 0;
    list-style: none;
  }
  .row {
    display: grid;
    grid-template-columns: 12px 1fr auto;
    grid-template-areas: 'dot name pv' '. when when';
    align-items: center;
    column-gap: 6px;
    width: 100%;
    padding: 6px 6px 6px 4px;
    border-radius: var(--r-md);
    text-align: left;
  }
  .row:hover {
    background: var(--raised);
  }
  .dot {
    grid-area: dot;
    width: 6px;
    height: 6px;
    border-radius: 50%;
  }
  .row.on .dot {
    background: var(--accent);
  }
  .name {
    grid-area: name;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--muted);
  }
  .row.on .name {
    color: var(--ink);
  }
  .when {
    grid-area: when;
    font-size: 12px;
    color: var(--muted);
  }
  .pv {
    grid-area: pv;
    padding: 0 5px;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-xs);
    font-size: 11px;
    line-height: 16px;
    color: var(--muted);
  }
  .pv.old {
    border-color: var(--accent);
    color: var(--accent);
  }
</style>
