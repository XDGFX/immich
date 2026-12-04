<script lang="ts">
  // PROTOTYPE, throwaway (XDGFX/immich#17): every Fotufilm stock in one place, over the right-hand
  // column. Search, filter by kind, and previews of this photo through each stock with its name in
  // plain type, grouped under each maker's heading (its mark from ./brands, else its name).
  // Hover previews on the photo, a click chooses and closes, Esc or the close button closes without
  // changing anything. It slides in from the right on a long ease-out and leaves faster.
  import { fly } from 'svelte/transition';
  import StudioIcon from './StudioIcon.svelte';
  import {
    FILMS,
    FILM_BRANDS,
    FILM_GROUPS,
    brandOf,
    protoEdit,
    shortName,
    type FilmGroup,
  } from './prototype-state.svelte.ts';

  // Each maker's logo, pre-rendered white and trimmed to its edges (brands/*.webp; sources and
  // provenance in brands/). A maker without one is headed by its name.
  const MARKS = import.meta.glob('./brands/*.webp', {
    eager: true,
    query: '?url',
    import: 'default',
  }) as Record<string, string>;
  const markOf = (brand: string) => MARKS[`./brands/${brand.toLowerCase()}.webp`];

  // Optical sizing: logos are given equal area rather than equal height, so a long, light wordmark
  // and a short, heavy one carry about the same weight. Height = √(area ÷ aspect), within bounds.
  const LOGO_AREA = 1560;
  function sizeLogo(e: Event) {
    const img = e.currentTarget as HTMLImageElement;
    const aspect = img.naturalWidth / img.naturalHeight;
    img.style.height = `${Math.min(22, Math.max(13, Math.sqrt(LOGO_AREA / aspect)))}px`;
  }
  const speedOf = (n: string) => n.match(/\d+\w?$/)?.[0] ?? '';
  // The speed, unless the name already carries it ("800T", "C200").
  const extraSpeed = (title: string, n: string) => {
    const s = speedOf(n);
    return title.includes(s) ? '' : s;
  };
  const titleOf = (n: string) => n.replace(/ \d+\w?$/, '');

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
    FILM_BRANDS.map((b) => ({ b, items: shown.filter((f) => brandOf(f) === b) })).filter((s) => s.items.length),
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
    {#each sections as s (s.b)}
      {@const mark = markOf(s.b)}
      <section>
        <h4 class="maker" aria-label={s.b}>
          {#if mark}<img src={mark} alt="" onload={sizeLogo} />{:else}{s.b}{/if}
        </h4>
        <div class="grid">
          {#each s.items as f (f.id)}
            <button
              type="button"
              class="item"
              class:on={f.name === protoEdit.current.film}
              aria-pressed={f.name === protoEdit.current.film}
              onmouseenter={() => (protoEdit.hoverFilm = f.name)}
              onmouseleave={() => (protoEdit.hoverFilm = null)}
              onfocus={() => (protoEdit.hoverFilm = f.name)}
              onblur={() => (protoEdit.hoverFilm = null)}
              onclick={() => {
                protoEdit.setFilm(f.name);
                close();
              }}
            >
              <span class="thumb">
                <img
                  src={thumb}
                  alt=""
                  loading="lazy"
                  style:filter={protoEdit.filter({ ...protoEdit.current, film: f.name }, false)}
                />
              </span>
              <span class="cap">
                <span class="title">{titleOf(shortName(f))}</span>
                {#if extraSpeed(titleOf(shortName(f)), f.name)}<span class="speed"
                    >{extraSpeed(titleOf(shortName(f)), f.name)}</span
                  >{/if}
              </span>
            </button>
          {/each}
        </div>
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
    justify-content: center;
    gap: 2px;
    margin-top: 10px;
  }
  /* Same option style as the editor's crop ratios: no outline, a faint lift on hover, raised when chosen. */
  .kinds button {
    height: 28px;
    padding: 0 10px;
    border-radius: var(--r-md, 6px);
    font-size: 12px;
    color: var(--muted);
    transition:
      color 0.15s ease-out,
      background-color 0.15s ease-out;
  }
  .kinds button:hover {
    color: var(--ink);
    background: color-mix(in srgb, var(--raised) 55%, transparent);
  }
  .kinds button.on {
    color: var(--ink);
    background: var(--raised);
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
    margin-top: 26px;
  }
  /* The maker's mark heads its section, in the same white as the type; a maker without one yet
     is set as a quiet name. */
  .maker {
    display: flex;
    align-items: center;
    height: 22px;
    margin: 0 0 10px;
    font-size: 13px;
    font-weight: 600;
    letter-spacing: 0.02em;
    color: var(--ink);
  }
  .maker img {
    height: 18px;
    width: auto;
  }
  .grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 12px 10px;
  }
  .item {
    display: flex;
    flex-direction: column;
    gap: 6px;
    text-align: left;
  }
  .thumb {
    display: block;
    aspect-ratio: 3 / 2;
    overflow: hidden;
    border-radius: var(--r-sm, 4px);
    box-shadow: 0 0 0 1px var(--line);
    transition: box-shadow 0.15s ease-out;
  }
  .thumb img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .item:hover .thumb,
  .item:focus-visible .thumb {
    box-shadow: 0 0 0 1px rgb(255 255 255 / 0.4);
  }
  .item.on .thumb {
    box-shadow:
      0 0 0 1px #000,
      0 0 0 2.5px var(--accent);
  }
  .cap {
    display: flex;
    align-items: baseline;
    gap: 5px;
    min-width: 0;
  }
  .title {
    font-size: 13px;
    color: var(--muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    transition: color 0.15s ease-out;
  }
  .item:hover .title,
  .item.on .title {
    color: var(--ink);
  }
  .speed {
    font-size: 11.5px;
    font-variant-numeric: tabular-nums;
    color: var(--muted);
  }
  .item.on .speed {
    color: var(--accent);
  }
  .empty {
    margin: 24px 0;
    color: var(--muted);
    text-align: center;
  }
</style>
