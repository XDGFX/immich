<script lang="ts">
  // PROTOTYPE, throwaway (XDGFX/immich#17): every Fotufilm stock in one place, over the right-hand
  // column. Search, filter by kind, and compact edge-print strips grouped by kind, two across.
  // Hover previews on the photo, a click chooses and closes, Esc or the close button closes without
  // changing anything. It slides in from the right on a long ease-out and leaves faster.
  import { fly } from 'svelte/transition';
  import FilmEdge from './FilmEdge.svelte';
  import StudioIcon from './StudioIcon.svelte';
  import { FILMS, FILM_GROUPS, protoEdit, type FilmGroup } from './prototype-state.svelte.ts';

  let { thumb, onclose }: { thumb: string; onclose: () => void } = $props();

  const easeOut = (t: number) => 1 - Math.pow(1 - t, 4);
  const easeIn = (t: number) => t * t * t;
  const reduce = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  let query = $state('');
  let group = $state<FilmGroup | 'All'>('All');
  let search = $state<HTMLInputElement>();

  const stocks = FILMS.filter((f) => f.id !== 'none');
  const shown = $derived(
    stocks.filter(
      (f) => (group === 'All' || f.group === group) && f.name.toLowerCase().includes(query.trim().toLowerCase()),
    ),
  );
  const sections = $derived(
    FILM_GROUPS.map((g) => ({ g, items: shown.filter((f) => f.group === g) })).filter((s) => s.items.length),
  );
  const countOf = (g: FilmGroup) => stocks.filter((f) => f.group === g).length;

  $effect(() => {
    search?.focus({ preventScroll: true });
  });

  // Esc closes the browser before anything else in the editor reacts to it.
  function onkeydown(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.stopPropagation();
      e.preventDefault();
      close();
    }
  }

  function close() {
    protoEdit.hoverFilm = null;
    onclose();
  }
</script>

<svelte:window onkeydowncapture={onkeydown} />

<div
  class="browser"
  role="dialog"
  aria-label="Film stocks"
  in:fly={{ x: 28, duration: reduce ? 0 : 340, easing: easeOut, opacity: 0 }}
  out:fly={{ x: 16, duration: reduce ? 0 : 180, easing: easeIn, opacity: 0 }}
>
  <header class="head">
    <h3>Films <span class="total">{stocks.length}</span></h3>
    <button type="button" class="close" onclick={close} aria-label="Close film stocks" title="Esc"
      ><StudioIcon name="close" size={14} /></button
    >
  </header>

  <div class="tools">
    <input
      bind:this={search}
      bind:value={query}
      type="search"
      class="search"
      placeholder="Search films"
      aria-label="Search films"
    />
    <div class="kinds" role="group" aria-label="Kind of film">
      <button type="button" class:on={group === 'All'} onclick={() => (group = 'All')}>All</button>
      {#each FILM_GROUPS as g (g)}
        <button type="button" class:on={group === g} onclick={() => (group = g)}
          >{g} <span class="n">{countOf(g)}</span></button
        >
      {/each}
    </div>
  </div>

  <div class="list">
    <button
      type="button"
      class="none"
      class:on={protoEdit.current.film === 'None'}
      onmouseenter={() => (protoEdit.hoverFilm = 'None')}
      onmouseleave={() => (protoEdit.hoverFilm = null)}
      onclick={() => {
        protoEdit.setFilm('None');
        close();
      }}>No film</button
    >
    {#each sections as s (s.g)}
      <section>
        <h4>{s.g}</h4>
        <FilmEdge {thumb} stocks={s.items} compact onpick={close} />
      </section>
    {:else}
      <p class="empty">No film matches “{query}”.</p>
    {/each}
  </div>
</div>

<style>
  .browser {
    position: absolute;
    inset: 0;
    z-index: 5;
    display: flex;
    flex-direction: column;
    background: var(--panel);
    border-left: 1px solid var(--line);
    box-shadow: -18px 0 40px rgb(0 0 0 / 0.55);
  }
  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 16px var(--pad) 10px;
  }
  h3 {
    margin: 0;
    font-size: var(--title-size);
    font-weight: var(--title-weight);
  }
  .total {
    margin-left: 6px;
    font-weight: 400;
    color: var(--muted);
  }
  .close {
    display: grid;
    place-items: center;
    width: 28px;
    height: 28px;
    border-radius: 6px;
    color: var(--muted);
  }
  .close:hover {
    color: var(--ink);
    background: var(--raised);
  }
  .tools {
    padding: 0 var(--pad) 12px;
    border-bottom: 1px solid var(--line);
  }
  .search {
    width: 100%;
    height: 32px;
    padding: 0 10px;
    border-radius: 6px;
    border: 1px solid var(--line-strong);
    background: #0a0a0a;
    color: var(--ink);
    font: inherit;
    font-size: 13px;
    outline: none;
    transition: border-color 0.15s ease-out;
  }
  .search::placeholder {
    color: var(--muted);
  }
  .search:focus {
    border-color: color-mix(in srgb, var(--accent) 60%, transparent);
  }
  .kinds {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin-top: 10px;
  }
  .kinds button {
    padding: 3px 9px;
    border-radius: 999px;
    font-size: 12px;
    color: var(--muted);
    box-shadow: inset 0 0 0 1px var(--line-strong);
    transition:
      color 0.15s ease-out,
      background-color 0.15s ease-out;
  }
  .kinds button:hover {
    color: var(--ink);
  }
  .kinds button.on {
    color: var(--ink);
    background: var(--raised);
    box-shadow: inset 0 0 0 1px rgb(255 255 255 / 0.25);
  }
  .n {
    margin-left: 2px;
    color: var(--muted);
    font-variant-numeric: tabular-nums;
  }
  .list {
    flex: 1;
    overflow-y: auto;
    padding: 12px var(--pad) 28px;
    scrollbar-width: thin;
  }
  .none {
    width: 100%;
    margin-bottom: 14px;
    padding: 7px 10px;
    border-radius: 6px;
    text-align: left;
    font-size: 13px;
    color: var(--muted);
    box-shadow: inset 0 0 0 1px var(--line);
  }
  .none:hover,
  .none.on {
    color: var(--ink);
  }
  .none.on {
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--accent) 60%, transparent);
  }
  section + section {
    margin-top: 18px;
  }
  h4 {
    margin: 0 0 8px;
    font-size: 12px;
    font-weight: 500;
    color: var(--muted);
  }
  .empty {
    margin: 24px 0;
    color: var(--muted);
    text-align: center;
  }
</style>
