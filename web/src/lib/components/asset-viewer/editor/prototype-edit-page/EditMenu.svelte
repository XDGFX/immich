<script lang="ts">
  // PROTOTYPE, throwaway (XDGFX/immich#21), variant B: the current edit's name in the top bar opens a
  // list of every edit, like a document's version history. Revert and restore sit at the bottom.
  import StudioIcon from './StudioIcon.svelte';
  import { CURRENT_PROCESS, edits, scenario } from './edits-state.svelte.ts';

  let open = $state(false);
  const saved = $derived(edits.entries.filter((e) => e.kind === 'saved'));
</script>

<svelte:window onkeydown={(e) => e.key === 'Escape' && (open = false)} />

<div class="wrap">
  <button type="button" class="name" aria-haspopup="menu" aria-expanded={open} onclick={() => (open = !open)}>
    <span class="ed">{edits.current.name}</span>
    <span class="chev" class:open><StudioIcon name="chevron" size={12} /></span>
  </button>
  {#if open}
    <button type="button" class="scrim" aria-label="Close" onclick={() => (open = false)}></button>
    <div class="menu" role="menu">
      <p class="head">Saved edits</p>
      {#each saved as e (e.id)}
        <button
          type="button"
          role="menuitemradio"
          aria-checked={e.id === edits.currentId}
          class="item"
          class:on={e.id === edits.currentId}
          onclick={() => {
            edits.choose(e.id);
            open = false;
          }}
        >
          <span class="tick" aria-hidden="true"></span>
          <span class="nm">{e.name}</span>
          <span class="meta"
            >{e.when} ·
            <span class:old={(e.process ?? CURRENT_PROCESS) < CURRENT_PROCESS}>process {e.process}</span></span
          >
        </button>
      {/each}
      {#if edits.current.kind !== 'saved'}
        <p class="note">Showing the {edits.current.name.toLowerCase()}. It’s saved as an edit when you save.</p>
      {/if}
      <div class="sep"></div>
      <button
        type="button"
        class="item act"
        onclick={() => {
          edits.revert();
          open = false;
        }}>Revert to original</button
      >
      {#if scenario.lightroom}
        <button
          type="button"
          class="item act"
          onclick={() => {
            edits.reimport();
            open = false;
          }}>Restore Lightroom edit</button
        >
      {/if}
    </div>
  {/if}
</div>

<style>
  .wrap {
    position: relative;
    margin-left: 8px;
  }
  .name {
    display: flex;
    align-items: center;
    gap: 6px;
    height: 30px;
    padding: 0 8px;
    border-radius: var(--r-md);
    color: var(--ink);
  }
  .name:hover {
    background: var(--raised);
  }
  .chev {
    display: inline-flex;
    color: var(--muted);
    transform: rotate(90deg);
    transition: transform var(--t-fade) var(--ease-out);
  }
  .chev.open {
    transform: rotate(-90deg);
  }
  .scrim {
    position: fixed;
    inset: 0;
    z-index: 40;
    cursor: default;
  }
  .menu {
    position: absolute;
    top: calc(100% + 6px);
    left: 0;
    z-index: 41;
    width: 300px;
    padding: 6px;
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
  .head {
    margin: 4px 8px 6px;
    font-size: 12px;
    color: var(--muted);
  }
  .item {
    display: grid;
    grid-template-columns: 14px 1fr;
    grid-template-areas: 'tick nm' '. meta';
    width: 100%;
    padding: 6px 8px 6px 4px;
    border-radius: var(--r-md);
    text-align: left;
  }
  .item:hover {
    background: var(--raised);
  }
  .tick {
    grid-area: tick;
    align-self: center;
    width: 6px;
    height: 6px;
    border-radius: 50%;
  }
  .item.on .tick {
    background: var(--accent);
  }
  .nm {
    grid-area: nm;
  }
  .meta {
    grid-area: meta;
    font-size: 12px;
    color: var(--muted);
  }
  .old {
    color: var(--accent);
  }
  .act {
    display: block;
    padding-left: 18px;
    color: var(--muted);
  }
  .act:hover {
    color: var(--ink);
  }
  .note {
    margin: 6px 8px;
    font-size: 12px;
    color: var(--muted);
  }
  .sep {
    height: 1px;
    margin: 6px 4px;
    background: var(--line);
  }
</style>
