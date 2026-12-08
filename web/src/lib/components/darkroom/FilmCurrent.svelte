<script lang="ts">
  // Immich fork: the Film panel's current stock. Its name, speed, maker and kind from
  // the engine's film profiles, and six colour patches and a ramp as the film renders them. Clicking
  // it opens the film browser; the plain stock list below is kept for keyboard and tests.
  import { menuLabel } from '#lib/darkroom/film-browser.ts';
  import type { Signature } from '#lib/darkroom/film-signature.ts';
  import { filmSignature } from '#lib/darkroom/film-signatures.ts';
  import { selectKey } from '#lib/utils/i18n.ts';
  import { STOCKS } from '@immich/edit-model';
  import { t, type Translations } from 'svelte-i18n';

  /** The signature's patches, in film-signature.ts's PATCHES order. */
  const PATCH_NAMES: Translations[] = [
    'darkroom_patch_skin',
    'darkroom_patch_sky',
    'darkroom_patch_foliage',
    'darkroom_patch_red',
    'darkroom_patch_yellow',
    'darkroom_patch_blue',
  ];

  let {
    stock,
    onchange,
    onopen,
  }: { stock: string | null; onchange: (stock: string | null) => void; onopen: () => void } = $props();

  const film = $derived(stock ? STOCKS[stock] : undefined);
  const speed = $derived(film?.name.match(/(\d+)\D*$/)?.[1]);
  const choices = Object.values(STOCKS).sort(
    (a, b) => (a.maker ?? '').localeCompare(b.maker ?? '') || a.name.localeCompare(b.name),
  );

  let signature = $state<Signature>();
  $effect(() => {
    signature = undefined;
    if (!stock) {
      return;
    }
    const wanted = stock;
    filmSignature(wanted)
      .then((result) => {
        if (stock === wanted) {
          signature = result;
        }
      })
      .catch(() => {});
  });
</script>

<button
  type="button"
  class="current"
  data-testid="darkroom-stock"
  data-stock={stock ?? ''}
  title={$t('darkroom_film_browser_open')}
  onclick={onopen}
>
  <span class="line">
    <span class="name">{film?.name ?? stock ?? $t('darkroom_no_film')}</span>
    {#if speed}<span class="speed">{speed}</span>{/if}
  </span>
  {#if film}
    <span class="about">
      {#if film.maker}<span data-testid="darkroom-stock-maker">{film.maker}</span>{/if}
      <span data-testid="darkroom-stock-kind" data-kind={film.kind}
        >{$t('darkroom_film_kind', { values: { kind: selectKey(film.kind) } })}</span
      >
    </span>
    {#if signature}
      <span class="patches" data-testid="darkroom-stock-patches" title={$t('darkroom_film_patches')}>
        {#each signature.patches as colour, index (index)}<i style:background={colour} title={$t(PATCH_NAMES[index])}
          ></i>{/each}
      </span>
      <span class="ramp" style:background={`linear-gradient(90deg,${signature.ramp.join(',')})`}></span>
    {/if}
  {/if}
</button>

<label class="pick">
  <span>{$t('darkroom_film_stock')}</span>
  <select value={stock ?? ''} onchange={(event) => onchange(event.currentTarget.value || null)}>
    <option value="">{$t('darkroom_no_film')}</option>
    {#each choices as choice (choice.id)}
      <option value={choice.id}>{menuLabel(choice)}</option>
    {/each}
  </select>
</label>

<style>
  .current {
    display: block;
    width: calc(100% + 16px);
    margin: 0 -8px;
    padding: 4px 8px 10px;
    border-radius: var(--r-md);
    text-align: left;
    transition: background-color var(--t-fade) ease-out;
  }
  .current:hover {
    background: color-mix(in srgb, var(--raised) 55%, transparent);
  }
  .line {
    display: flex;
    align-items: baseline;
    gap: 8px;
  }
  .name {
    font-size: 16px;
    font-weight: 500;
  }
  /* The speed is a fact about the film, not state: the accent is kept for state. */
  .speed {
    color: var(--muted);
    font-weight: 600;
  }
  .about {
    display: flex;
    gap: 10px;
    margin-top: 2px;
    color: var(--muted);
    font-size: 12.5px;
  }
  .patches {
    display: grid;
    grid-template-columns: repeat(6, 1fr);
    gap: 4px;
    margin-top: 10px;
  }
  .patches i {
    height: 14px;
    border-radius: var(--r-xs);
    box-shadow: inset 0 0 0 1px var(--line);
  }
  .ramp {
    display: block;
    height: 6px;
    margin-top: 6px;
    border-radius: var(--r-xs);
  }
  /* The menu's column may shrink below its longest film name, so it never widens the panel. */
  .pick {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    align-items: center;
    gap: 10px;
    margin-bottom: 6px;
    color: var(--muted);
    font-size: 13px;
  }
  select {
    min-width: 0;
    width: 100%;
    padding: 4px 8px;
    border-radius: var(--r-sm);
    background: var(--raised);
    color: var(--ink);
    box-shadow: inset 0 0 0 1px var(--line);
  }
</style>
