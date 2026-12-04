<script lang="ts">
  // PROTOTYPE, throwaway (XDGFX/immich#26): every drawn lens side by side at one scale, standing on
  // its mount, to judge whether generated outlines read as the real lenses. Esc or Close to leave.
  import LensIcon from './LensIcon.svelte';
  import { bounds, extension, LENSES } from './lens-icons.ts';
  import { lensUi, setLensUi } from './lens-ui.svelte.ts';

  let long = $state(false);
  const SCALE = 2.6;
</script>

<svelte:window onkeydown={(e) => e.key === 'Escape' && setLensUi({ lineup: false })} />

<div class="lineup" role="dialog" aria-label="Lens line-up">
  <header>
    <h2>Lenses at true relative scale</h2>
    <label><input type="checkbox" bind:checked={long} /> Zooms at the extended end</label>
    <button type="button" class="ghost" onclick={() => setLensUi({ lineup: false })}>Close</button>
  </header>
  <div class="row">
    {#each LENSES as l (l.id)}
      {@const f = long ? (l.extend?.at === 'wide' ? l.focal[0] : l.focal[1]) : (l.extend?.at === 'wide' ? l.focal[1] : l.focal[0])}
      {@const b = bounds(l, extension(l, f))}
      <button
        type="button"
        class="cell"
        class:on={lensUi.lens === l.id}
        onclick={() => setLensUi({ lens: l.id, lineup: false })}
      >
        <LensIcon lens={l} focal={f} scale={SCALE} detail={lensUi.detail} upright />
        <span class="name">{l.short}</span>
        <span class="meta">{l.mount} · ⌀{Math.round(b.r * 2)} × {Math.round(b.x1)} mm</span>
        {#if l.estimated.length}<span class="meta est">estimated: {l.estimated.join(', ')}</span>{/if}
      </button>
    {/each}
  </div>
  <div class="scale" style:width="{50 * SCALE}px"><span>50 mm</span></div>
</div>

<style>
  .lineup {
    position: fixed;
    inset: 0;
    z-index: 1500;
    display: flex;
    flex-direction: column;
    gap: 32px;
    padding: 28px 40px;
    overflow: auto;
    background: var(--bg, #000);
    color: var(--ink);
    font-family: var(--sans);
  }
  header {
    display: flex;
    align-items: center;
    gap: 24px;
  }
  h2 {
    flex: 1;
    font-size: var(--title-size);
    font-weight: var(--title-weight);
  }
  label {
    font-size: 13px;
    color: var(--muted);
  }
  .row {
    display: flex;
    align-items: flex-end;
    gap: 48px;
    flex-wrap: wrap;
  }
  .cell {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
    max-width: 180px;
    color: var(--ink);
    text-align: center;
  }
  .cell :global(svg) {
    margin-bottom: 10px;
  }
  .cell.on :global(svg) {
    color: var(--accent);
  }
  .name {
    font-size: 13px;
    font-weight: 500;
  }
  .meta {
    font-size: 11px;
    color: var(--muted);
    font-variant-numeric: tabular-nums;
  }
  .est {
    opacity: 0.7;
  }
  .scale {
    height: 6px;
    border: 1px solid var(--muted);
    border-top: 0;
    font-size: 11px;
    color: var(--muted);
  }
  .scale span {
    position: relative;
    top: 8px;
  }
</style>
