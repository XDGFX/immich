<script lang="ts">
  // PROTOTYPE, throwaway (XDGFX/immich#17): each stock as a short strip of its own negative, three
  // frames of this photo through that stock, with edge print along the rebate the way film is
  // labelled on the film itself: the stock, frame numbers and arrows, in our own type. The base
  // colour follows the kind of film (masked orange for colour negative, clear for slide, grey for
  // black and white). Hover previews on the main photo; the chosen strip is at full light.
  import { FILMS, protoEdit, type FilmStock } from './prototype-state.svelte.ts';

  let { thumb }: { thumb: string } = $props();

  const BASE: Record<FilmStock['kind'], { base: string; ink: string }> = {
    colour: { base: '#3a2414', ink: '#e3a64e' },
    tungsten: { base: '#2b1f19', ink: '#e3a64e' },
    slide: { base: '#0e0e0e', ink: '#d8d2c4' },
    mono: { base: '#202020', ink: '#d6d6d6' },
  };
  const FRAME = [12, 13, 14];
  const edge = (f: FilmStock) => (f.name === 'None' ? 'NO FILM' : f.name.toUpperCase());
</script>

<div class="strips" role="listbox" aria-label="Film stock">
  {#each FILMS as f, i (f.id)}
    {@const s = BASE[f.kind]}
    <button
      type="button"
      role="option"
      class="strip"
      class:on={f.name === protoEdit.current.film}
      aria-selected={f.name === protoEdit.current.film}
      aria-label={f.name === 'None' ? 'No film' : f.name}
      style:--base={f.name === 'None' ? '#111' : s.base}
      style:--ink={f.name === 'None' ? '#8e8e8e' : s.ink}
      onmouseenter={() => (protoEdit.hoverFilm = f.name)}
      onmouseleave={() => (protoEdit.hoverFilm = null)}
      onfocus={() => (protoEdit.hoverFilm = f.name)}
      onblur={() => (protoEdit.hoverFilm = null)}
      onclick={() => protoEdit.setFilm(f.name)}
    >
      <span class="rebate top">
        <span class="print"
          >{edge(f)}<i>▸</i>{FRAME[0] + i * 3}<i>▸</i>{FRAME[0] + i * 3}A<span class="gap"></span>{edge(f)}<i>▸</i
          >{FRAME[1] + i * 3}</span
        >
      </span>
      <span class="frames">
        {#each FRAME as n (n)}
          <span class="frame">
            <img src={thumb} alt="" style:filter={protoEdit.filter({ ...protoEdit.current, film: f.name }, false)} />
          </span>
        {/each}
      </span>
      <span class="rebate bottom"></span>
    </button>
  {/each}
</div>

<style>
  .strips {
    display: flex;
    flex-direction: column;
    gap: 10px;
    margin-bottom: 16px;
  }
  .strip {
    display: block;
    width: 100%;
    background: var(--base);
    border-radius: 2px;
    filter: brightness(0.62) saturate(0.85);
    transition: filter 0.18s ease-out;
  }
  .strip:hover,
  .strip:focus-visible,
  .strip.on {
    filter: none;
  }
  .strip.on {
    box-shadow:
      0 0 0 1px #000,
      0 0 0 2.5px var(--accent);
  }
  .rebate {
    position: relative;
    display: block;
    height: 13px;
    overflow: hidden;
  }
  /* Sprocket holes as small rounded slots. */
  .rebate::before {
    content: '';
    position: absolute;
    inset: 3px 0;
    background: radial-gradient(closest-side, #000 calc(100% - 1px), transparent);
    background-size: 9px 7px;
    background-repeat: repeat-x;
    opacity: 0.85;
    mask-image: repeating-linear-gradient(90deg, #000 0 5px, transparent 5px 9px);
  }
  /* The top rebate carries the edge print; holes only along the bottom, so they never cross it. */
  .rebate.top::before {
    content: none;
  }
  .print {
    position: absolute;
    left: 8px;
    top: 1px;
    display: flex;
    align-items: center;
    gap: 5px;
    white-space: nowrap;
    font-family: 'IBM Plex Mono', ui-monospace, monospace;
    font-size: 8.5px;
    font-weight: 500;
    letter-spacing: 0.14em;
    line-height: 11px;
    color: var(--ink);
    opacity: 0.85;
  }
  .print i {
    font-style: normal;
    font-size: 7px;
    opacity: 0.8;
  }
  .gap {
    width: 26px;
  }
  .frames {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 4px;
    padding: 0 4px;
  }
  .frame {
    display: block;
    aspect-ratio: 3 / 2;
    overflow: hidden;
    border-radius: 1px;
  }
  .frame img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
</style>
