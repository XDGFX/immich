<script lang="ts">
  // PROTOTYPE, throwaway (XDGFX/immich#21), variant B: a small mark beside an import-flagged setting.
  import type { ImportFlag } from './edits-state.svelte.ts';

  let { flags }: { flags: ImportFlag[] } = $props();
  const dropped = $derived(flags.some((f) => f.level === 'dropped'));
</script>

{#if flags.length}
  <span
    class="fm"
    class:dropped
    role="img"
    aria-label="Imported approximately"
    title={flags.map((f) => `${f.label}: ${f.level}. ${f.why}`).join('\n\n')}
  ></span>
{/if}

<style>
  .fm {
    display: inline-block;
    flex: none;
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--accent);
    cursor: help;
  }
  .fm.dropped {
    background: transparent;
    box-shadow: inset 0 0 0 1.5px var(--accent);
  }
</style>
