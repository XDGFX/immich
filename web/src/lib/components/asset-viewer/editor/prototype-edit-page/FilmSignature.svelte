<script lang="ts">
  // PROTOTYPE, throwaway (XDGFX/immich#17): each stock as its signature. The same reference patches
  // (two skin tones, sky, foliage, a red, a yellow) and a grey ramp, all run through that stock, so
  // stocks compare at a glance by what they do to colour and tone. Hover previews on the main photo.
  import { FILMS, protoEdit } from './prototype-state.svelte.ts';

  const PATCHES = [
    { c: '#e2b49a', label: 'Light skin' },
    { c: '#8d5a3f', label: 'Dark skin' },
    { c: '#6f97c9', label: 'Sky' },
    { c: '#4f7a3a', label: 'Foliage' },
    { c: '#c23f35', label: 'Red' },
    { c: '#e3c24a', label: 'Yellow' },
  ];
  const nameOf = (n: string) => (n === 'None' ? 'No film' : n.replace(/ \d+\w?$/, ''));
  const speedOf = (n: string) => n.match(/\d+\w?$/)?.[0] ?? '';
</script>

<div class="sigs" role="listbox" aria-label="Film stock">
  {#each FILMS as f (f.id)}
    {@const filter = protoEdit.filter({ ...protoEdit.current, film: f.name }, false)}
    <button
      type="button"
      role="option"
      class="sig"
      class:on={f.name === protoEdit.current.film}
      aria-selected={f.name === protoEdit.current.film}
      aria-label={f.name === 'None' ? 'No film' : f.name}
      onmouseenter={() => (protoEdit.hoverFilm = f.name)}
      onmouseleave={() => (protoEdit.hoverFilm = null)}
      onfocus={() => (protoEdit.hoverFilm = f.name)}
      onblur={() => (protoEdit.hoverFilm = null)}
      onclick={() => protoEdit.setFilm(f.name)}
    >
      <span class="id">
        <span class="name">{nameOf(f.name)}</span>
        <span class="speed">{speedOf(f.name)}</span>
      </span>
      <span class="chart" style:filter>
        <span class="patches">
          {#each PATCHES as p (p.label)}<span class="patch" style:background={p.c} title={p.label}></span>{/each}
        </span>
        <span class="ramp"></span>
      </span>
    </button>
  {/each}
</div>

<style>
  .sigs {
    display: flex;
    flex-direction: column;
    gap: 2px;
    margin: 0 -8px 14px;
  }
  .sig {
    display: grid;
    grid-template-columns: 84px 1fr;
    align-items: center;
    column-gap: 12px;
    padding: 8px;
    border-radius: 7px;
    text-align: left;
    transition: background-color 0.15s ease-out;
  }
  .sig:hover,
  .sig:focus-visible {
    background: var(--raised);
  }
  .sig.on {
    background: var(--raised);
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--accent) 55%, transparent);
  }
  .id {
    display: flex;
    flex-direction: column;
    gap: 1px;
  }
  .name {
    font-size: 13.5px;
    font-weight: 500;
    color: var(--muted);
    transition: color 0.15s ease-out;
  }
  .sig:hover .name,
  .sig.on .name {
    color: var(--ink);
  }
  .speed {
    font-size: 11.5px;
    font-variant-numeric: tabular-nums;
    color: var(--muted);
  }
  .sig.on .speed {
    color: var(--accent);
  }
  .chart {
    display: flex;
    flex-direction: column;
    gap: 3px;
  }
  .patches {
    display: grid;
    grid-template-columns: repeat(6, 1fr);
    gap: 3px;
  }
  .patch {
    aspect-ratio: 1;
    border-radius: 2px;
  }
  /* Black to white in eleven steps, so a stock's contrast and toe read at a glance. */
  .ramp {
    height: 8px;
    border-radius: 2px;
    background: linear-gradient(
      90deg,
      #000 0 9.09%,
      #1a1a1a 0 18.18%,
      #333 0 27.27%,
      #4d4d4d 0 36.36%,
      #666 0 45.45%,
      #808080 0 54.54%,
      #999 0 63.63%,
      #b3b3b3 0 72.72%,
      #ccc 0 81.81%,
      #e6e6e6 0 90.9%,
      #fff 0
    );
  }
</style>
