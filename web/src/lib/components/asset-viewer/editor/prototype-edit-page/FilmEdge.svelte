<script lang="ts">
  // PROTOTYPE, throwaway (XDGFX/immich#17): each stock as one frame of its own negative, this photo
  // through that stock, with its signature (reference patches and a grey scale run through the
  // stock) down the side, and edge print along the rebate the way film is
  // labelled on the film itself: the stock, frame numbers and arrows, in our own type. The base
  // colour follows the kind of film (masked orange for colour negative, clear for slide, grey for
  // black and white). Hover previews on the main photo; the chosen strip is at full light.
  import { FILMS, protoEdit, type FilmStock } from './prototype-state.svelte.ts';

  let {
    thumb,
    stocks = FILMS,
    compact = false,
    onpick,
  }: { thumb: string; stocks?: FilmStock[]; compact?: boolean; onpick?: (name: string) => void } = $props();

  const BASE: Record<FilmStock['kind'], { base: string; ink: string }> = {
    colour: { base: '#3a2414', ink: '#e3a64e' },
    tungsten: { base: '#2b1f19', ink: '#e3a64e' },
    slide: { base: '#0e0e0e', ink: '#d8d2c4' },
    mono: { base: '#202020', ink: '#d6d6d6' },
  };
  const FRAME = 12;
  const PATCHES = [
    { c: '#e2b49a', label: 'Light skin' },
    { c: '#8d5a3f', label: 'Dark skin' },
    { c: '#6f97c9', label: 'Sky' },
    { c: '#4f7a3a', label: 'Foliage' },
    { c: '#c23f35', label: 'Red' },
    { c: '#e3c24a', label: 'Yellow' },
  ];
  const edge = (f: FilmStock) => (f.name === 'None' ? 'NO FILM' : f.name.toUpperCase());
</script>

<div class="strips" class:compact role="listbox" aria-label="Film stock">
  {#each stocks as f (f.id)}
    {@const i = FILMS.indexOf(f)}
    {@const s = BASE[f.kind]}
    {@const filter = protoEdit.filter({ ...protoEdit.current, film: f.name }, false)}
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
      onclick={() => {
        protoEdit.setFilm(f.name);
        onpick?.(f.name);
      }}
    >
      <span class="rebate top">
        <span class="print"
          >{edge(f)}<i>▸</i>{FRAME + i}{#if !compact}<i>▸</i>{FRAME + i}A{/if}</span
        >
      </span>
      <span class="body">
        <span class="frame"><img src={thumb} alt="" style:filter loading="lazy" /></span>
        {#if !compact}
          <!-- The stock's signature, down the side of the frame: reference patches and a grey scale
               run through the stock. -->
          <span class="sig" style:filter>
            <span class="patches">
              {#each PATCHES as p (p.label)}<span class="patch" style:background={p.c} title={p.label}></span>{/each}
            </span>
            <span class="ramp" title="Grey scale"></span>
          </span>
        {/if}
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
    border-radius: var(--r-md, 6px);
    overflow: hidden;
  }
  /* Every preview stays at full light. The chosen strip is marked on the film itself: its edge print
     is printed in safelight red with a dot, the rest sit quieter. */
  .strip .print {
    opacity: 0.55;
    transition:
      opacity 0.15s ease-out,
      color 0.15s ease-out;
  }
  .strip:hover .print,
  .strip:focus-visible .print {
    opacity: 0.9;
  }
  .strip.on .print {
    opacity: 1;
    color: var(--accent);
  }
  .strip.on .print::before {
    content: '';
    width: 5px;
    height: 5px;
    margin-right: 1px;
    border-radius: 50%;
    background: var(--accent);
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
  .body {
    display: grid;
    grid-template-columns: 1fr 16px;
    align-items: center;
    column-gap: 7px;
    padding: 0 6px 0 4px;
  }
  /* Compact, for the film browser: two across, one frame, a shorter edge print, no signature. */
  .strips.compact {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
    margin: 0;
  }
  .compact .body {
    grid-template-columns: 1fr;
    padding: 0 3px;
  }
  .compact .rebate {
    height: 11px;
  }
  .compact .print {
    left: 5px;
    right: 5px;
    top: 0;
    font-size: 7.5px;
    letter-spacing: 0.1em;
    overflow: hidden;
  }
  .frame {
    display: block;
    aspect-ratio: 3 / 2;
    overflow: hidden;
    border-radius: var(--r-sm, 4px);
  }
  /* The signature, kept small and quiet: a column of six tiny patches and a hairline grey scale,
     there to glance at, not to read. */
  .sig {
    display: grid;
    grid-template-columns: 7px 3px;
    column-gap: 3px;
    justify-content: end;
    opacity: 0.7;
    transition: opacity 0.15s ease-out;
  }
  .strip:hover .sig,
  .strip.on .sig {
    opacity: 0.95;
  }
  .patches {
    display: grid;
    grid-template-rows: repeat(6, 7px);
    gap: 3px;
  }
  .patch {
    border-radius: 2px;
  }
  /* White at the top to black at the bottom in eleven steps. */
  .ramp {
    border-radius: 2px;
    background: linear-gradient(
      #fff 0 9.09%,
      #e6e6e6 0 18.18%,
      #ccc 0 27.27%,
      #b3b3b3 0 36.36%,
      #999 0 45.45%,
      #808080 0 54.54%,
      #666 0 63.63%,
      #4d4d4d 0 72.72%,
      #333 0 81.81%,
      #1a1a1a 0 90.9%,
      #000 0
    );
  }
  .frame img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
</style>
