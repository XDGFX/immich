<script lang="ts">
  // PROTOTYPE, throwaway (XDGFX/immich#17): film stocks as previews of this photo, each carrying the
  // film's own wordmark in white, cut from the canister photos with their wear left in (./logos).
  // A stock without a wordmark yet shows its name. Hover previews on the main photo; nothing moves.
  import { FILMS, protoEdit } from './prototype-state.svelte.ts';

  let { thumb, layout = 'grid' }: { thumb: string; layout?: 'grid' | 'row' } = $props();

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
      class="print"
      class:on={f.name === protoEdit.current.film}
      aria-selected={f.name === protoEdit.current.film}
      aria-label={f.name === 'None' ? 'No film' : f.name}
      onmouseenter={() => (protoEdit.hoverFilm = f.name)}
      onmouseleave={() => (protoEdit.hoverFilm = null)}
      onfocus={() => (protoEdit.hoverFilm = f.name)}
      onblur={() => (protoEdit.hoverFilm = null)}
      onclick={() => protoEdit.setFilm(f.name)}
    >
      <img
        class="photo"
        src={thumb}
        alt=""
        style:filter={protoEdit.filter({ ...protoEdit.current, film: f.name }, false)}
      />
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
  .prints.grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
    margin-bottom: 14px;
  }
  .prints.row {
    display: flex;
    gap: 8px;
    overflow-x: auto;
    padding: 2px var(--pad) 12px;
    scrollbar-width: none;
  }
  .print {
    position: relative;
    display: block;
    aspect-ratio: 3 / 2;
    overflow: hidden;
    border-radius: 5px;
    box-shadow: 0 0 0 1px var(--line);
    transition: box-shadow 0.15s ease-out;
  }
  .row .print {
    flex: 0 0 132px;
  }
  .print:hover,
  .print:focus-visible {
    box-shadow: 0 0 0 1px rgb(255 255 255 / 0.4);
  }
  .print.on {
    box-shadow:
      0 0 0 1px #000,
      0 0 0 2.5px var(--accent);
  }
  .photo {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  /* The wordmark sits low on the print over a soft scrim, like a maker's stamp. */
  .mark {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    display: flex;
    align-items: flex-end;
    height: 62%;
    padding: 0 9px 8px;
    background: linear-gradient(transparent, rgb(0 0 0 / 0.72));
  }
  .logo {
    max-width: 78%;
    max-height: 30px;
    object-fit: contain;
    object-position: left bottom;
    opacity: 0.92;
    filter: drop-shadow(0 1px 1px rgb(0 0 0 / 0.6));
  }
  .name {
    font-size: 12.5px;
    font-weight: 600;
    letter-spacing: 0.01em;
    color: rgb(255 255 255 / 0.92);
  }
</style>
