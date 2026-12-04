<script lang="ts">
  // PROTOTYPE, throwaway (XDGFX/immich#17): swatches for trying highlight colours. Not part of the design.
  import { ACCENTS, accentUi, setAccent, type Accent } from './accent.svelte.ts';
</script>

{#if import.meta.env.DEV}
  <div class="picker" role="group" aria-label="Highlight colour (prototype)">
    {#each Object.entries(ACCENTS) as [key, a] (key)}
      <button
        type="button"
        title={a.label}
        aria-label={a.label}
        aria-pressed={accentUi.accent === key}
        class:on={accentUi.accent === key}
        style:background={a.colour}
        onclick={() => setAccent(key as Accent)}
      ></button>
    {/each}
    <span>{ACCENTS[accentUi.accent].label}</span>
  </div>
{/if}

<style>
  .picker {
    position: fixed;
    right: 16px;
    bottom: 16px;
    z-index: 2000;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 10px;
    border-radius: 999px;
    background: #fde047;
    color: #000;
    font:
      500 12px system-ui,
      sans-serif;
    box-shadow:
      0 0 0 2px #000,
      0 8px 24px rgb(0 0 0 / 0.5);
  }
  button {
    width: 18px;
    height: 18px;
    border-radius: 50%;
    box-shadow: inset 0 0 0 1px rgb(0 0 0 / 0.4);
  }
  button.on {
    outline: 2px solid #000;
    outline-offset: 2px;
  }
  span {
    margin-left: 4px;
  }
</style>
