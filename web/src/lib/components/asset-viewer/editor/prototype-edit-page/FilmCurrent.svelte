<script lang="ts">
  // PROTOTYPE, throwaway (XDGFX/immich#17): the chosen film stock as the Film panel shows it. Its
  // name and speed in plain type, its maker, and its signature (reference patches and a grey scale
  // run through the stock). The whole row opens the film browser.
  import StudioIcon from './StudioIcon.svelte';
  import { brandOf, protoEdit, shortName, type FilmStock } from './prototype-state.svelte.ts';

  let { stock, onopen }: { stock: FilmStock; onopen: () => void } = $props();

  const PATCHES = ['#e2b49a', '#8d5a3f', '#6f97c9', '#4f7a3a', '#c23f35', '#e3c24a'];
  const none = $derived(stock.id === 'none');
  const filter = $derived(protoEdit.filter({ ...protoEdit.current, film: stock.name }, false));
  const name = $derived(none ? 'No film' : shortName(stock).replace(/ \d+\w?$/, ''));
  const speed = $derived.by(() => {
    const s = none ? '' : (stock.name.match(/\d+\w?$/)?.[0] ?? '');
    return name.includes(s) ? '' : s;
  });
</script>

<button type="button" class="current" onclick={onopen} aria-label={`Film: ${stock.name}. Choose another`}>
  <span class="id">
    <span class="line"
      ><span class="name">{name}</span>{#if speed}<span class="speed">{speed}</span>{/if}</span
    >
    <span class="maker">{none ? 'Choose a film' : `${brandOf(stock)} · ${stock.group}`}</span>
  </span>
  <span class="sig" style:filter aria-hidden="true">
    <span class="patches"
      >{#each PATCHES as c (c)}<i style:background={c}></i>{/each}</span
    >
    <span class="ramp"></span>
  </span>
  <span class="go" aria-hidden="true"><StudioIcon name="chevron" size={12} /></span>
</button>

<style>
  .current {
    display: grid;
    grid-template-columns: 1fr auto 12px;
    align-items: center;
    column-gap: 14px;
    width: calc(100% + 16px);
    margin: 0 -8px 12px;
    padding: 10px 8px;
    border-radius: var(--r-md, 6px);
    text-align: left;
    transition: background-color 0.15s ease-out;
  }
  .current:hover,
  .current:focus-visible {
    background: var(--raised);
  }
  .id {
    display: flex;
    flex-direction: column;
    gap: 3px;
    min-width: 0;
  }
  .line {
    display: flex;
    align-items: baseline;
    gap: 7px;
  }
  .name {
    font-size: 17px;
    font-weight: 600;
    letter-spacing: -0.005em;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .speed {
    font-size: 14px;
    font-variant-numeric: tabular-nums;
    color: var(--accent);
  }
  .maker {
    font-size: 12px;
    color: var(--muted);
  }
  .sig {
    display: flex;
    flex-direction: column;
    gap: 3px;
    width: 96px;
  }
  .patches {
    display: grid;
    grid-template-columns: repeat(6, 1fr);
    gap: 3px;
  }
  .patches i {
    height: 12px;
    border-radius: var(--r-xs, 3px);
  }
  .ramp {
    height: 4px;
    border-radius: 2px;
    background: linear-gradient(90deg, #000, #fff);
  }
  .go {
    color: var(--muted);
    transition:
      color 0.15s ease-out,
      transform 0.25s var(--ease-out, ease-out);
  }
  .current:hover .go {
    color: var(--ink);
    transform: translateX(2px);
  }
</style>
