<script lang="ts">
  // PROTOTYPE, throwaway (XDGFX/immich#26): switch the lens drawing and where it sits. Not part of the design.
  import { LENSES } from './lens-icons.ts';
  import { LENS_DRAW, LENS_STRIP, lensUi, setLensUi, type LensStrip } from './lens-ui.svelte.ts';
  import type { Detail } from './lens-icons.ts';
</script>

{#if import.meta.env.DEV}
  <div class="picker" role="group" aria-label="Lens icons (prototype)">
    <div class="row">
      {#each Object.entries(LENS_DRAW) as [key, label] (key)}
        <button type="button" class:on={lensUi.detail === key} onclick={() => setLensUi({ detail: key as Detail })}
          >{label}</button
        >
      {/each}
      <span class="sep"></span>
      {#each Object.entries(LENS_STRIP) as [key, label] (key)}
        <button type="button" class:on={lensUi.strip === key} onclick={() => setLensUi({ strip: key as LensStrip })}
          >{label}</button
        >
      {/each}
    </div>
    <div class="row">
      <select
        value={lensUi.lens ?? ''}
        onchange={(e) => setLensUi({ lens: (e.currentTarget as HTMLSelectElement).value || null })}
      >
        <option value="">Lens from EXIF</option>
        {#each LENSES as l (l.id)}<option value={l.id}>{l.short}</option>{/each}
      </select>
      <button type="button" class:on={lensUi.lineup} onclick={() => setLensUi({ lineup: !lensUi.lineup })}
        >Line-up</button
      >
    </div>
  </div>
{/if}

<style>
  .picker {
    position: fixed;
    right: 16px;
    bottom: 16px;
    z-index: 2000;
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 4px;
    border-radius: 14px;
    background: #fde047;
    box-shadow:
      0 0 0 2px #000,
      0 8px 24px rgb(0 0 0 / 0.5);
    font:
      500 12px system-ui,
      sans-serif;
  }
  .row {
    display: flex;
    gap: 2px;
    align-items: center;
  }
  .sep {
    width: 1px;
    height: 16px;
    margin: 0 4px;
    background: #0004;
  }
  button {
    padding: 4px 10px;
    border-radius: 999px;
    color: #000;
  }
  button.on {
    background: #000;
    color: #fde047;
  }
  select {
    flex: 1;
    padding: 3px 6px;
    border-radius: 999px;
    background: #fff8;
    color: #000;
    font: inherit;
  }
</style>
