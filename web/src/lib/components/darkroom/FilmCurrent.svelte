<script lang="ts">
  // Immich fork: the Film panel's current stock. Its name, speed in the accent, maker and kind from
  // the engine's film profiles, and six colour patches and a ramp as the film renders them. A plain
  // stock list stands in for the film browser until it arrives.
  import type { Signature } from '#lib/darkroom/film-signature.ts';
  import { filmSignature } from '#lib/darkroom/film-signatures.ts';
  import { STOCKS } from '@immich/edit-model';
  import { t } from 'svelte-i18n';

  let { stock, onchange }: { stock: string | null; onchange: (stock: string | null) => void } = $props();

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

<div class="current" data-testid="darkroom-stock" data-stock={stock ?? ''}>
  <div class="line">
    <span class="name">{film?.name ?? stock ?? $t('darkroom_no_film')}</span>
    {#if speed}<span class="speed">{speed}</span>{/if}
  </div>
  {#if film}
    <div class="about">
      {#if film.maker}<span data-testid="darkroom-stock-maker">{film.maker}</span>{/if}
      <span data-testid="darkroom-stock-kind" data-kind={film.kind}
        >{$t('darkroom_film_kind', { values: { kind: film.kind } })}</span
      >
    </div>
    {#if signature}
      <div class="patches" data-testid="darkroom-stock-patches">
        {#each signature.patches as colour, index (index)}<i style:background={colour}></i>{/each}
      </div>
      <div class="ramp" style:background={`linear-gradient(90deg,${signature.ramp.join(',')})`}></div>
    {/if}
  {/if}
</div>

<label class="pick">
  <span>{$t('darkroom_film_stock')}</span>
  <select value={stock ?? ''} onchange={(event) => onchange(event.currentTarget.value || null)}>
    <option value="">{$t('darkroom_no_film')}</option>
    {#each choices as choice (choice.id)}
      <option value={choice.id}>{choice.maker ? `${choice.maker} ${choice.name}` : choice.name}</option>
    {/each}
  </select>
</label>

<style>
  .current {
    padding: 4px 0 10px;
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
  /* The speed is the film's one mark of state, so it takes the accent. */
  .speed {
    color: var(--accent);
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
    height: 6px;
    margin-top: 6px;
    border-radius: var(--r-xs);
  }
  .pick {
    display: grid;
    grid-template-columns: auto 1fr;
    align-items: center;
    gap: 10px;
    margin-bottom: 6px;
    color: var(--muted);
    font-size: 13px;
  }
  select {
    padding: 4px 8px;
    border-radius: var(--r-sm);
    background: var(--raised);
    color: var(--ink);
    box-shadow: inset 0 0 0 1px var(--line);
  }
</style>
