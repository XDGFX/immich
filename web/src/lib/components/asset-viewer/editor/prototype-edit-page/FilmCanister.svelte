<script lang="ts">
  // PROTOTYPE, throwaway (XDGFX/immich#17), round 7: every stock is the same photographed canister
  // (AI-generated, blank label). The stock's colour and lettering are laid on the label, then the
  // photo is multiplied back over them, so the tin's shading, scuffs and dust sit on top of the print.
  import canisterUrl from './canister.webp';
  import type { FilmStock } from './prototype-state.svelte.ts';

  let { stock, size = 1 }: { stock: FilmStock; size?: number } = $props();

  type Art = { body: string; ink: string; band: string; word: string };
  const ART: Record<string, Art> = {
    portra400: { body: '#b3372b', ink: '#fff3e4', band: '#e9b44c', word: 'NEG' },
    ektar100: { body: '#e2b852', ink: '#2a1b0c', band: '#b3372b', word: 'NEG' },
    gold200: { body: '#2f7756', ink: '#f6efdd', band: '#e9c44c', word: 'COL' },
    velvia50: { body: '#24477d', ink: '#f1f3f8', band: '#dcd3b8', word: 'E6' },
    cinestill800t: { body: '#2c6571', ink: '#eef5f2', band: '#dcb46d', word: 'TUNG' },
    trix400: { body: '#efebe1', ink: '#151515', band: '#151515', word: 'PAN' },
    delta3200: { body: '#1a1a1a', ink: '#f3f3f3', band: '#e0533d', word: 'PAN' },
  };
  // Tinted stand-in for a stock without its own photo yet; any Fotufilm stock gets a neutral one.
  const art = $derived(
    stock.id === 'none' ? undefined : (ART[stock.id] ?? { body: '#3a3a3a', ink: '#eee', band: '#777', word: '' }),
  );

  // A real photo per stock, when one has been dropped into ./canisters (see its README).
  const PHOTOS = import.meta.glob('./canisters/*.{webp,png,jpg,jpeg}', {
    eager: true,
    query: '?url',
    import: 'default',
  }) as Record<string, string>;
  const photo = $derived(Object.entries(PHOTOS).find(([path]) => path.replace(/^.*\/|\.\w+$/g, '') === stock.id)?.[1]);
</script>

<span class="can" class:empty={!art} style:--s={size} aria-hidden="true">
  {#if photo}
    <img class="photo real" src={photo} alt="" draggable="false" />
  {:else}
    <img class="photo" src={canisterUrl} alt="" draggable="false" />
  {/if}
  {#if art && !photo}
    <span class="label" style:--body={art.body} style:--ink={art.ink} style:--band={art.band}>
      <span class="band"></span>
      <span class="print"><b>{stock.iso}</b><small>{art.word}</small></span>
    </span>
    <img class="shade" src={canisterUrl} alt="" draggable="false" />
  {/if}
</span>

<style>
  .can {
    position: relative;
    display: block;
    width: calc(62px * var(--s));
    aspect-ratio: 264 / 360;
  }
  .photo,
  .shade {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    user-select: none;
  }
  /* The label area of the photo, measured from canister.webp. */
  .label,
  .shade {
    clip-path: inset(16% 25.5% 10.8% 4.5%);
  }
  .label {
    position: absolute;
    inset: 0;
    background: var(--body);
    color: var(--ink);
  }
  .band {
    position: absolute;
    top: 0;
    bottom: 0;
    left: 13%;
    width: 7%;
    background: var(--band);
  }
  .print {
    position: absolute;
    top: 19%;
    bottom: 15%;
    left: 26%;
    right: 27%;
    display: flex;
    align-items: center;
    gap: calc(3px * var(--s));
    /* Reads top to bottom, so it reads left to right once the reel lays the canister on its side. */
    writing-mode: vertical-rl;
    font-family: 'Barlow Semi Condensed', 'Hanken Grotesk', sans-serif;
    line-height: 1;
    overflow: hidden;
  }
  .print b {
    font-weight: 500;
    font-size: calc(19px * var(--s));
    letter-spacing: -0.03em;
  }
  .print small {
    font-size: calc(6.5px * var(--s));
    letter-spacing: 0.16em;
    opacity: 0.85;
  }
  /* The photo again, brightened so the label's middle multiplies to roughly white: the colour and type
     keep their value, and pick up the tin's roundness and wear. */
  .shade {
    mix-blend-mode: multiply;
    filter: brightness(1.55) contrast(1.15) grayscale(1);
  }
  .real {
    object-fit: contain;
  }
  .empty .photo {
    opacity: 0.38;
    filter: grayscale(1);
  }
</style>
