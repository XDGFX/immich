<script lang="ts">
  // Immich fork: every stock over the right-hand column, opened from the Film panel. Search, a filter
  // by kind, and one section per maker headed by its logo (its name when the server has none), each a
  // two-column grid of this photo through the stock. Hovering previews a stock on the photo; a click
  // chooses it as one step and closes. Esc closes it first (Darkroom.svelte).
  import type { Darkroom } from '#lib/darkroom/darkroom.svelte.ts';
  import { FILM_KIND_FILTERS, filmSections, withStock, type FilmKindFilter } from '#lib/darkroom/film-browser.ts';
  import { makerLogoUrl } from '#lib/queries/fotufilm-preset.query.ts';
  import { STOCKS, type Edit } from '@immich/edit-model';
  import { mdiClose } from '@mdi/js';
  import { onDestroy } from 'svelte';
  import { t, type Translations } from 'svelte-i18n';
  import { cubicIn } from 'svelte/easing';
  import { fly } from 'svelte/transition';
  import DarkroomIcon from './DarkroomIcon.svelte';
  import DarkroomThumb from './DarkroomThumb.svelte';
  import SegControl from './SegControl.svelte';

  let { darkroom, assetId, onclose }: { darkroom: Darkroom; assetId: string; onclose: () => void } = $props();

  const FILTER_LABELS: Record<FilmKindFilter, Translations> = {
    all: 'darkroom_film_browser_all',
    'colour-negative': 'darkroom_film_browser_negative',
    slide: 'darkroom_film_browser_slide',
    'black-and-white': 'darkroom_film_browser_black_and_white',
  };
  /** Logos get equal area rather than equal height, so a long light wordmark weighs as much as a short heavy one. */
  const LOGO_AREA = 1560;
  const reduceMotion = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

  let query = $state('');
  let kind = $state<FilmKindFilter>('all');
  /** Makers whose logo the server does not have, headed by their name instead. */
  let noLogo = $state<Record<string, boolean>>({});

  const sections = $derived(filmSections(query, kind));
  const total = Object.keys(STOCKS).length;
  const current = $derived(darkroom.edit.parts.film.stock);
  /** The edit the thumbnails start from; each swaps in its stock. */
  const base = $derived($state.snapshot(darkroom.edit) as Edit);

  const stockLabel = (stock: string | null) =>
    stock
      ? { key: 'darkroom_step_film' as const, values: { stock: STOCKS[stock]?.name ?? stock } }
      : { key: 'darkroom_step_film' as const, terms: { stock: 'darkroom_no_film' as const } };

  const hover = (stock: string | null) => (darkroom.hover = withStock(base, stock));
  const leave = () => (darkroom.hover = null);
  // Closed with a stock still under the pointer: the photo goes back to the edit.
  onDestroy(leave);

  const choose = (stock: string | null) => {
    darkroom.replace(withStock(base, stock), stockLabel(stock), 'film');
    onclose();
  };

  const sizeLogo = (event: Event) => {
    const image = event.currentTarget as HTMLImageElement;
    const aspect = image.naturalWidth / image.naturalHeight || 1;
    image.style.height = `${Math.min(22, Math.max(13, Math.sqrt(LOGO_AREA / aspect)))}px`;
  };

  const focusSearch = (input: HTMLInputElement) => {
    input.focus({ preventScroll: true });
  };
</script>

<div
  class="browser"
  role="dialog"
  aria-label={$t('darkroom_film_browser_title')}
  data-testid="darkroom-film-browser"
  out:fly={{ x: 16, duration: reduceMotion ? 0 : 180, easing: cubicIn, opacity: 0 }}
>
  <header class="head">
    <h3>{$t('darkroom_film_browser_title')} <span class="total">{total}</span></h3>
    <button type="button" class="close" onclick={onclose} aria-label={$t('darkroom_film_browser_close')} title="Esc"
      ><DarkroomIcon path={mdiClose} size={14} /></button
    >
  </header>

  <div class="tools">
    <input
      use:focusSearch
      bind:value={query}
      type="search"
      class="search"
      placeholder={$t('darkroom_film_browser_search')}
      aria-label={$t('darkroom_film_browser_search')}
    />
    <div class="kinds" data-kind={kind}>
      <SegControl
        label={$t('darkroom_film_browser_kind')}
        value={kind}
        onchange={(value) => (kind = value)}
        options={FILM_KIND_FILTERS.map((value) => ({ value, label: $t(FILTER_LABELS[value]) }))}
      />
    </div>
  </div>

  <div class="list">
    <button
      type="button"
      class="none"
      class:on={!current}
      aria-pressed={!current}
      data-stock=""
      onmouseenter={() => hover(null)}
      onmouseleave={leave}
      onfocus={() => hover(null)}
      onblur={leave}
      onclick={() => choose(null)}>{$t('darkroom_no_film')}</button
    >
    {#each sections as section (section.maker)}
      {const maker = section.maker}
      <section data-maker={maker ?? ''}>
        <h4
          class="maker"
          aria-label={maker ?? $t('darkroom_film_browser_other')}
          data-logo={maker && !noLogo[maker] ? 'image' : 'text'}
        >
          {#if maker && !noLogo[maker]}
            <img
              src={makerLogoUrl(maker)}
              alt=""
              onload={sizeLogo}
              onerror={() => (noLogo = { ...noLogo, [maker]: true })}
            />
          {:else}
            {maker ?? $t('darkroom_film_browser_other')}
          {/if}
        </h4>
        <div class="grid">
          {#each section.stocks as stock (stock.id)}
            <button
              type="button"
              class="item"
              class:on={stock.id === current}
              aria-pressed={stock.id === current}
              data-stock={stock.id}
              onmouseenter={() => hover(stock.id)}
              onmouseleave={leave}
              onfocus={() => hover(stock.id)}
              onblur={leave}
              onclick={() => choose(stock.id)}
            >
              <DarkroomThumb {assetId} edit={withStock(base, stock.id)} />
              <span class="cap">{stock.name}</span>
            </button>
          {/each}
        </div>
      </section>
    {:else}
      <p class="empty" data-testid="darkroom-film-browser-empty">
        {$t('darkroom_film_browser_empty', { values: { query } })}
      </p>
    {/each}
  </div>
</div>

<style>
  /* Over the right-hand column only; the photo stays in view to preview on. */
  .browser {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    z-index: 5;
    display: flex;
    flex-direction: column;
    width: var(--right-w);
    background: var(--panel);
    border-left: 1px solid var(--line);
    box-shadow: -18px 0 40px rgb(0 0 0 / 0.55);
    animation: arrive var(--t-layout) var(--ease-out);
  }
  @keyframes arrive {
    from {
      opacity: 0;
      transform: translateX(28px);
    }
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
    border-radius: var(--r-md);
    color: var(--muted);
  }
  .close:hover {
    color: var(--ink);
    background: var(--raised);
  }
  .tools {
    display: grid;
    gap: 10px;
    padding: 0 var(--pad) 12px;
    border-bottom: 1px solid var(--line);
  }
  .search {
    width: 100%;
    height: 32px;
    padding: 0 10px;
    border-radius: var(--r-md);
    border: 1px solid var(--line-strong);
    background: #0a0a0a;
    color: var(--ink);
    font: inherit;
    font-size: 13px;
    outline: none;
    transition: border-color var(--t-fade) ease-out;
  }
  .search::placeholder {
    color: var(--muted);
  }
  .search:focus {
    border-color: color-mix(in srgb, var(--accent) 60%, transparent);
  }
  /* Four equal options filling the panel's 296 px, padding included. */
  .kinds :global(.seg) {
    --w: 73px;
    font-size: 12px;
  }
  .list {
    flex: 1;
    overflow-y: auto;
    padding: 12px var(--pad) 28px;
    scrollbar-width: thin;
    scrollbar-color: var(--line-strong) transparent;
  }
  .none {
    width: 100%;
    margin-bottom: 14px;
    padding: 7px 10px;
    border-radius: var(--r-md);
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
  /* The maker's logo heads its section in the same white as the type; without one, its name. */
  .maker {
    display: flex;
    align-items: center;
    height: 22px;
    margin: 0 0 10px;
    font-size: 13px;
    font-weight: 600;
    letter-spacing: 0.02em;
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
    min-width: 0;
    text-align: left;
  }
  .item:hover :global(.thumb),
  .item:focus-visible :global(.thumb) {
    box-shadow: 0 0 0 1px rgb(255 255 255 / 0.4);
  }
  .item.on :global(.thumb) {
    box-shadow:
      0 0 0 1px #000,
      0 0 0 2.5px var(--accent);
  }
  .cap {
    overflow: hidden;
    font-size: 13px;
    color: var(--muted);
    white-space: nowrap;
    text-overflow: ellipsis;
    transition: color var(--t-fade) ease-out;
  }
  .item:hover .cap,
  .item.on .cap {
    color: var(--ink);
  }
  .empty {
    margin: 24px 0;
    color: var(--muted);
    text-align: center;
  }
</style>
