<script lang="ts">
  // PROTOTYPE, throwaway (XDGFX/immich#21): pick how edits and flags appear (?edits=) and what this
  // photo's sidecar holds. Not part of the design. Bottom left, clear of the other two pills.
  import { EDIT_STYLES, edits, editsUi, scenario, setEditStyle, type EditStyle } from './edits-state.svelte.ts';

  const SWITCHES: [keyof typeof scenario, string][] = [
    ['lightroom', 'Has Lightroom edit'],
    ['oldProcess', 'Old process'],
    ['changedInLightroom', 'Changed in Lightroom'],
    ['unreadable', 'Sidecar unreadable'],
    ['importFlags', 'Import flags'],
  ];

  function flip(key: keyof typeof scenario) {
    scenario[key] = !scenario[key];
    if (key === 'oldProcess' || key === 'lightroom') {
      edits.reset();
    }
  }
</script>

{#if import.meta.env.DEV}
  <div class="picker" role="group" aria-label="Edits and flags (prototype)">
    {#each Object.entries(EDIT_STYLES) as [key, label] (key)}
      <button
        type="button"
        class:on={editsUi.style === key}
        title={label}
        onclick={() => setEditStyle(key as EditStyle)}>{key}</button
      >
    {/each}
    <span class="sep"></span>
    {#each SWITCHES as [key, label] (key)}
      <button type="button" class="chk" class:on={scenario[key]} onclick={() => flip(key)}>{label}</button>
    {/each}
    <button type="button" class="chk" onclick={() => edits.reset()}>Reset</button>
  </div>
{/if}

<style>
  .picker {
    position: fixed;
    left: 16px;
    bottom: 60px;
    z-index: 2000;
    display: flex;
    flex-wrap: wrap;
    max-width: 520px;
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
  button {
    padding: 4px 10px;
    border-radius: 999px;
    color: #000;
  }
  button.on {
    background: #000;
    color: #fde047;
  }
  .sep {
    width: 1px;
    margin: 2px 4px;
    background: #000;
  }
</style>
