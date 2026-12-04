<script lang="ts">
  // PROTOTYPE, throwaway (XDGFX/immich#17): a film stock drawn as a small 35 mm canister. Metal caps,
  // a cylinder-shaded label in the stock's own colour with its speed running up the side, and the
  // film leader poking out. Our own stock designs; CSS only so it stays crisp at any size.
  import type { FilmStock } from './prototype-state.svelte.ts';

  let { stock, size = 1 }: { stock: FilmStock; size?: number } = $props();

  type Art = { body: string; ink: string; stripe: string; word: string };
  const ART: Record<string, Art> = {
    'Colour negative 400': { body: '#b9352a', ink: '#fbe9d6', stripe: '#e8b04a', word: 'NEG' },
    'Colour negative 100': { body: '#ddb049', ink: '#2b1d0e', stripe: '#b9352a', word: 'NEG' },
    'Consumer colour 200': { body: '#2e7553', ink: '#f2ead8', stripe: '#e8c04a', word: 'COL' },
    'Slide 50': { body: '#22457c', ink: '#eef1f6', stripe: '#d9d1b8', word: 'E6' },
    'Tungsten 800': { body: '#2b6470', ink: '#e9f1ee', stripe: '#d9b36b', word: 'TUNG' },
    'B&W 400': { body: '#e9e4d8', ink: '#141414', stripe: '#141414', word: 'PAN' },
    'B&W 3200': { body: '#161616', ink: '#f1f1f1', stripe: '#e0533d', word: 'PAN' },
  };
  const art = $derived(ART[stock.name]);
</script>

<span class="can" class:empty={!art} style:--s={size} aria-hidden="true">
  <span class="nub"></span>
  <span class="cap top"></span>
  <span class="body" style:--body={art?.body} style:--ink={art?.ink} style:--stripe={art?.stripe}>
    {#if art}
      <span class="stripe"></span>
      <span class="label"><b>{stock.iso}</b><small>{art.word}</small></span>
    {/if}
  </span>
  <span class="cap bottom"></span>
  {#if art}<span class="leader"></span>{/if}
</span>

<style>
  .can {
    --w: calc(34px * var(--s));
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: center;
    width: calc(var(--w) + 12px * var(--s));
    padding-top: calc(4px * var(--s));
  }
  .nub {
    position: absolute;
    top: 0;
    width: calc(9px * var(--s));
    height: calc(5px * var(--s));
    border-radius: 1px 1px 0 0;
    background: linear-gradient(90deg, #5c5c5c, #c9c9c9 40%, #7a7a7a);
  }
  /* Brushed metal: a horizontal sweep for the cylinder, a hairline highlight on the rim. */
  .cap {
    width: calc(var(--w) + 3px * var(--s));
    height: calc(6px * var(--s));
    border-radius: calc(2px * var(--s));
    background:
      linear-gradient(180deg, rgb(255 255 255 / 0.35), transparent 45%, rgb(0 0 0 / 0.25)),
      linear-gradient(90deg, #4a4a4a, #d6d6d6 32%, #f2f2f2 40%, #8d8d8d 70%, #3e3e3e);
    box-shadow: 0 1px 1px rgb(0 0 0 / 0.5);
  }
  .body {
    position: relative;
    width: var(--w);
    height: calc(54px * var(--s));
    overflow: hidden;
    background: var(--body, transparent);
    color: var(--ink);
  }
  /* The roundness of the tin: light from the upper left, falling off at both edges. */
  .body::after {
    content: '';
    position: absolute;
    inset: 0;
    background: linear-gradient(
      90deg,
      rgb(0 0 0 / 0.45),
      rgb(255 255 255 / 0.16) 26%,
      rgb(255 255 255 / 0.04) 40%,
      rgb(0 0 0 / 0.08) 70%,
      rgb(0 0 0 / 0.5)
    );
    pointer-events: none;
  }
  .stripe {
    position: absolute;
    top: 0;
    bottom: 0;
    left: 16%;
    width: calc(4px * var(--s));
    background: var(--stripe);
    opacity: 0.9;
  }
  .label {
    position: absolute;
    inset: calc(4px * var(--s)) 0;
    display: flex;
    align-items: center;
    justify-content: flex-start;
    gap: calc(3px * var(--s));
    writing-mode: vertical-rl;
    transform: rotate(180deg);
    padding-right: calc(6px * var(--s));
    font-family: 'Barlow Semi Condensed', 'Hanken Grotesk', sans-serif;
    line-height: 1;
  }
  .label b {
    font-weight: 500;
    font-size: calc(17px * var(--s));
    letter-spacing: -0.02em;
  }
  .label small {
    font-size: calc(7.5px * var(--s));
    letter-spacing: 0.12em;
    opacity: 0.85;
  }
  /* The film leader: translucent amber base with two sprocket holes. */
  .leader {
    position: absolute;
    right: 0;
    top: calc(26px * var(--s));
    width: calc(9px * var(--s));
    height: calc(22px * var(--s));
    border-radius: 0 calc(3px * var(--s)) calc(3px * var(--s)) 0;
    background:
      radial-gradient(circle at 50% 28%, #000 0 calc(1.4px * var(--s)), transparent calc(1.6px * var(--s))),
      radial-gradient(circle at 50% 72%, #000 0 calc(1.4px * var(--s)), transparent calc(1.6px * var(--s))),
      linear-gradient(90deg, #4a2a12, #8a5524);
    opacity: 0.9;
  }
  .empty .body {
    border-left: 1px dashed rgb(255 255 255 / 0.25);
    border-right: 1px dashed rgb(255 255 255 / 0.25);
  }
  .empty .cap,
  .empty .nub {
    opacity: 0.35;
  }
</style>
