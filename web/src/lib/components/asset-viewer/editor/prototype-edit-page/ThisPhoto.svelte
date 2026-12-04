<script lang="ts">
  // PROTOTYPE, throwaway (XDGFX/immich#21), variant C: what the photo is flagged for, as a short
  // section at the top of the right panel. Gone when there's nothing to say.
  import { CURRENT_PROCESS, edits, scenario } from './edits-state.svelte.ts';

  const flags = $derived(edits.importFlags);
  let more = $state(false);
</script>

{#if edits.flagCount}
  <section class="tp">
    <h3 class="h">This photo</h3>
    {#if scenario.unreadable}
      <p class="row"><span>Sidecar unreadable; showing the last edit seen</span></p>
    {/if}
    {#if edits.changedInLightroom}
      <p class="row">
        <span>Changed in Lightroom since import</span>
        <button type="button" class="a" onclick={() => edits.reimport()}>Re-import</button>
        <button type="button" class="a q" onclick={() => edits.keepMine()}>Keep</button>
      </p>
    {/if}
    {#if edits.oldProcess}
      <p class="row">
        <span>Process {edits.current.process} of {CURRENT_PROCESS}</span>
        <button type="button" class="a" onclick={() => (edits.comparing = true)}>Update…</button>
      </p>
    {/if}
    {#if flags.length}
      <p class="row">
        <span>{flags.length} settings imported approximately</span>
        <button type="button" class="a" onclick={() => (more = !more)}>{more ? 'Less' : 'Which'}</button>
      </p>
      {#if more}
        <ul>
          {#each flags as f (f.label)}<li title={f.why}><b>{f.label}</b> {f.level}</li>{/each}
        </ul>
      {/if}
    {/if}
  </section>
{/if}

<style>
  .tp {
    padding: 14px var(--pad);
    border-bottom: 1px solid var(--line);
    animation: in var(--t-fade) ease-out;
  }
  @keyframes in {
    from {
      opacity: 0;
    }
  }
  .h {
    margin: 0 0 6px;
    font-size: var(--title-size);
    font-weight: var(--title-weight);
  }
  .row {
    display: flex;
    align-items: baseline;
    gap: 10px;
    margin: 0;
    padding: 3px 0;
    font-size: 13px;
    color: var(--muted);
  }
  .row span {
    flex: 1;
  }
  .row span::before {
    content: '';
    display: inline-block;
    width: 5px;
    height: 5px;
    margin-right: 8px;
    border-radius: 50%;
    background: var(--accent);
    vertical-align: middle;
  }
  .a {
    color: var(--ink);
  }
  .a.q {
    color: var(--muted);
  }
  ul {
    margin: 4px 0 0 13px;
    padding: 0;
    list-style: none;
    font-size: 12px;
    color: var(--muted);
  }
  b {
    font-weight: 500;
    color: var(--ink);
  }
</style>
