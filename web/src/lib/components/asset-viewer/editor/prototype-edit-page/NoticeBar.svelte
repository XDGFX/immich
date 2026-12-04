<script lang="ts">
  // PROTOTYPE, throwaway (XDGFX/immich#21), variant A: everything this photo is flagged for, one line
  // each above the photo, each with its own action.
  import { CURRENT_PROCESS, edits, scenario } from './edits-state.svelte.ts';

  const flags = $derived(edits.importFlags);
  const approx = $derived(flags.filter((f) => f.level === 'approximated').length);
  const dropped = $derived(flags.filter((f) => f.level === 'dropped').length);
</script>

{#if edits.flagCount}
  <div class="notices">
    {#if scenario.unreadable}
      <p class="n">
        <i class="mark" aria-hidden="true"></i>
        <span class="msg"
          >The sidecar couldn’t be read, so this is the edit Immich last saw. Saving will rewrite the sidecar.</span
        >
        <button type="button" class="act" title="IMG_4821.CR2.xmp, line 38: unclosed ff:Edits">Details</button>
      </p>
    {/if}
    {#if edits.changedInLightroom}
      <p class="n">
        <i class="mark" aria-hidden="true"></i>
        <span class="msg">Changed in Lightroom since this edit was imported.</span>
        <button type="button" class="act" onclick={() => edits.reimport()}>Re-import</button>
        <button type="button" class="act quiet" onclick={() => edits.keepMine()}>Keep mine</button>
      </p>
    {/if}
    {#if edits.oldProcess}
      <p class="n">
        <i class="mark" aria-hidden="true"></i>
        <span class="msg">Made on process {edits.current.process}. Process {CURRENT_PROCESS} is current.</span>
        <button type="button" class="act" onclick={() => (edits.comparing = true)}>Compare and update…</button>
      </p>
    {/if}
    {#if flags.length}
      <p class="n">
        <i class="mark soft" aria-hidden="true"></i>
        <span class="msg"
          >Imported from Lightroom: {approx} approximated{#if dropped}, {dropped} dropped{/if}.</span
        >
        <button type="button" class="act" onclick={() => (edits.flagsOpen = !edits.flagsOpen)}
          >{edits.flagsOpen ? 'Hide' : 'Show'}</button
        >
      </p>
      {#if edits.flagsOpen}
        <ul class="list">
          {#each flags as f (f.label)}
            <li><span class="fl">{f.label}</span><span class="lv">{f.level}</span><span class="why">{f.why}</span></li>
          {/each}
        </ul>
      {/if}
    {/if}
  </div>
{/if}

<style>
  .notices {
    border-bottom: 1px solid var(--line);
    padding: 6px var(--pad);
    animation: in var(--t-fade) ease-out;
  }
  @keyframes in {
    from {
      opacity: 0;
    }
  }
  .n {
    display: flex;
    align-items: center;
    gap: 10px;
    margin: 0;
    min-height: 30px;
    font-size: 13px;
  }
  .mark {
    width: 6px;
    height: 6px;
    flex: none;
    border-radius: 50%;
    background: var(--accent);
  }
  .mark.soft {
    background: transparent;
    box-shadow: inset 0 0 0 1px var(--accent);
  }
  .msg {
    flex: 1;
    color: var(--ink);
  }
  .act {
    color: var(--ink);
    text-decoration: underline;
    text-decoration-color: var(--line-strong);
    text-underline-offset: 3px;
  }
  .act.quiet {
    color: var(--muted);
  }
  .list {
    margin: 2px 0 8px 16px;
    padding: 0;
    list-style: none;
    font-size: 12px;
  }
  .list li {
    display: grid;
    grid-template-columns: 110px 90px 1fr;
    gap: 8px;
    padding: 4px 0;
    border-top: 1px solid var(--line);
    color: var(--muted);
  }
  .fl {
    color: var(--ink);
  }
</style>
