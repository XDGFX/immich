<script lang="ts">
  // PROTOTYPE, throwaway (XDGFX/immich#17): film stocks as previews of this photo, one per row, with
  // the film's own wordmark beside it in pure white: cut from the canister photos as hard black and
  // white, wear left in (./logos). A stock without a wordmark yet shows its name. Hover previews on
  // the main photo; nothing moves.
  import { FILMS, protoEdit } from './prototype-state.svelte.ts';

  let { thumb, layout = 'column' }: { thumb: string; layout?: 'column' | 'row' } = $props();

  const LOGOS = import.meta.glob('./logos/*.webp', { eager: true, query: '?url', import: 'default' }) as Record<
    string,
    string
  >;
  const logoOf = (id: string) => LOGOS[`./logos/${id}.webp`];
</script>

<div class={['prints', layout]} role="listbox" aria-label="Film stock">
  {#each FILMS as f (f.id)}
    {@const logo = logoOf(f.id)}
    <button
      type="button"
      role="option"
      class="stock"
      class:on={f.name === protoEdit.current.film}
      aria-selected={f.name === protoEdit.current.film}
      aria-label={f.name === 'None' ? 'No film' : f.name}
      onmouseenter={() => (protoEdit.hoverFilm = f.name)}
      onmouseleave={() => (protoEdit.hoverFilm = null)}
      onfocus={() => (protoEdit.hoverFilm = f.name)}
      onblur={() => (protoEdit.hoverFilm = null)}
      onclick={() => protoEdit.setFilm(f.name)}
    >
      <span class="thumb">
        <img src={thumb} alt="" style:filter={protoEdit.filter({ ...protoEdit.current, film: f.name }, false)} />
      </span>
      <span class="mark">
        {#if logo}
          <img class="logo" src={logo} alt="" />
        {:else}
          <span class="name">{f.name === 'None' ? 'No film' : f.name}</span>
        {/if}
      </span>
    </button>
  {/each}
</div>

<style>
  .prints.column {
    display: flex;
    flex-direction: column;
    gap: 2px;
    margin: 0 -8px 14px;
  }
  .prints.row {
    display: flex;
    gap: 14px;
    overflow-x: auto;
    padding: 2px var(--pad) 12px;
    scrollbar-width: none;
  }
  .stock {
    display: grid;
    grid-template-columns: 96px 1fr;
    align-items: center;
    column-gap: 16px;
    padding: 6px 8px;
    border-radius: 7px;
    text-align: left;
    transition: background-color 0.15s ease-out;
  }
  .row .stock {
    flex: 0 0 auto;
    grid-template-columns: 1fr;
    row-gap: 8px;
    justify-items: start;
    padding: 0;
  }
  .column .stock:hover,
  .column .stock:focus-visible {
    background: var(--raised);
  }
  .thumb {
    position: relative;
    display: block;
    width: 96px;
    aspect-ratio: 3 / 2;
    overflow: hidden;
    border-radius: 4px;
    box-shadow: 0 0 0 1px var(--line);
  }
  .row .thumb {
    width: 112px;
  }
  .stock.on .thumb {
    box-shadow:
      0 0 0 1px #000,
      0 0 0 2.5px var(--accent);
  }
  .thumb img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .mark {
    display: flex;
    align-items: center;
    min-width: 0;
    height: 40px;
  }
  .row .mark {
    height: 28px;
  }
  .logo {
    max-width: 100%;
    max-height: 100%;
    object-fit: contain;
    object-position: left center;
  }
  .name {
    font-size: 14px;
    font-weight: 600;
    color: var(--muted);
    transition: color 0.15s ease-out;
  }
  .stock:hover .name,
  .stock.on .name {
    color: #fff;
  }
</style>
