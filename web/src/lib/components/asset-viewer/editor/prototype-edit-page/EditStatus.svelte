<script lang="ts">
  // PROTOTYPE, throwaway (XDGFX/immich#21), variant B: one status mark in the top bar for everything
  // the photo is flagged for, opening a popover. Process updates are judged by holding a button.
  import { CURRENT_PROCESS, edits, scenario } from './edits-state.svelte.ts';

  let open = $state(false);
  const flags = $derived(edits.importFlags);
</script>

{#if edits.flagCount}
  <div class="wrap">
    <button
      type="button"
      class="status"
      class:lit={open}
      aria-expanded={open}
      title="This photo is flagged"
      onclick={() => (open = !open)}
    >
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"
        ><circle cx="8" cy="8" r="6" /><path d="M8 5v3.5M8 11h.01" stroke-linecap="round" /></svg
      >
      <span class="n">{edits.flagCount}</span>
    </button>
    {#if open}
      <button type="button" class="scrim" aria-label="Close" onclick={() => (open = false)}></button>
      <div class="pop">
        {#if scenario.unreadable}
          <section>
            <p class="t">Sidecar couldn’t be read</p>
            <p class="d">Showing the edit Immich last saw. The sidecar is left alone until you save.</p>
          </section>
        {/if}
        {#if edits.changedInLightroom}
          <section>
            <p class="t">Changed in Lightroom</p>
            <p class="d">The Lightroom edit was changed after this edit was imported.</p>
            <div class="acts">
              <button type="button" class="btn" onclick={() => edits.keepMine()}>Keep mine</button>
              <button type="button" class="btn" onclick={() => edits.reimport()}>Re-import</button>
            </div>
          </section>
        {/if}
        {#if edits.oldProcess}
          <section>
            <p class="t">Process {edits.current.process}</p>
            <p class="d">Made on an older process. Hold to see it on process {CURRENT_PROCESS}.</p>
            <div class="acts">
              <button
                type="button"
                class="btn hold"
                class:held={edits.holding === 'new'}
                onpointerenter={() => (edits.holding = 'old')}
                onpointerleave={() => (edits.holding = null)}
                onpointerdown={() => (edits.holding = 'new')}
                onpointerup={() => (edits.holding = 'old')}>Hold to compare</button
              >
              <button
                type="button"
                class="btn primary"
                onclick={() => {
                  edits.holding = null;
                  edits.updateProcess();
                }}>Update</button
              >
            </div>
          </section>
        {/if}
        {#if flags.length}
          <section>
            <p class="t">Imported from Lightroom</p>
            <p class="d">
              {flags.length} settings didn’t come across exactly. They’re marked
              <i class="dot" aria-hidden="true"></i> in the panels; hover a mark for why.
            </p>
          </section>
        {/if}
      </div>
    {/if}
  </div>
{/if}

<style>
  .wrap {
    position: relative;
  }
  .status {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    height: 30px;
    padding: 0 8px;
    border-radius: var(--r-md);
    color: var(--accent);
  }
  .status:hover,
  .status.lit {
    background: var(--raised);
  }
  .n {
    font-size: 12px;
  }
  .scrim {
    position: fixed;
    inset: 0;
    z-index: 40;
    cursor: default;
  }
  .pop {
    position: absolute;
    top: calc(100% + 6px);
    right: 0;
    z-index: 41;
    width: 320px;
    padding: 4px 14px;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-lg);
    background: #0b0b0b;
    box-shadow: 0 16px 40px rgb(0 0 0 / 0.6);
    animation: drop var(--t-fold) var(--ease-out);
  }
  @keyframes drop {
    from {
      opacity: 0;
      transform: translateY(-4px);
    }
  }
  section {
    padding: 12px 0;
  }
  section + section {
    border-top: 1px solid var(--line);
  }
  .t {
    margin: 0 0 2px;
    font-weight: 600;
  }
  .d {
    margin: 0;
    font-size: 13px;
    color: var(--muted);
  }
  .dot {
    display: inline-block;
    width: 5px;
    height: 5px;
    border-radius: 50%;
    background: var(--accent);
    vertical-align: middle;
  }
  .acts {
    display: flex;
    gap: 8px;
    margin-top: 10px;
  }
  .btn {
    height: 28px;
    padding: 0 12px;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-md);
    font-size: 13px;
  }
  .btn:hover,
  .btn.held {
    background: var(--raised);
  }
  .btn.primary {
    border-color: var(--ink);
    background: var(--ink);
    color: #000;
  }
  .hold {
    user-select: none;
  }
</style>
