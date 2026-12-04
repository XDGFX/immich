<script lang="ts">
  // PROTOTYPE, throwaway (XDGFX/immich#17): switch the film browser between ideas. Not part of the design.
  import { FILM_STYLES, filmStyleUi, setFilmStyle, type FilmStyle } from './film-style.svelte.ts';
</script>

{#if import.meta.env.DEV}
  <div class="picker" role="group" aria-label="Film browser (prototype)">
    {#each Object.entries(FILM_STYLES) as [key, label] (key)}
      <button type="button" class:on={filmStyleUi.style === key} onclick={() => setFilmStyle(key as FilmStyle)}
        >{label}</button
      >
    {/each}
  </div>
{/if}

<style>
  .picker {
    position: fixed;
    right: 16px;
    bottom: 16px;
    z-index: 2000;
    display: flex;
    gap: 2px;
    padding: 4px;
    border-radius: 999px;
    background: #fde047;
    box-shadow:
      0 0 0 2px #000,
      0 8px 24px rgb(0 0 0 / 0.5);
    font:
      500 12px system-ui,
      sans-serif;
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
</style>
