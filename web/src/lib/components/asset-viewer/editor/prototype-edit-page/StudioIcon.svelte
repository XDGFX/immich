<script lang="ts">
  // PROTOTYPE, throwaway (XDGFX/immich#17): the handful of icons the editor chrome needs, drawn at one
  // 1.5 px stroke so they match each other instead of whatever font supplies a glyph.
  let { name, size = 16 }: { name: 'close' | 'undo' | 'redo' | 'chevron'; size?: number } = $props();
</script>

<svg
  width={size}
  height={size}
  viewBox="0 0 16 16"
  fill="none"
  stroke="currentColor"
  stroke-width="1.5"
  stroke-linecap="round"
  stroke-linejoin="round"
  aria-hidden="true"
>
  {#if name === 'close'}
    <path d="M4 4l8 8M12 4l-8 8" />
  {:else if name === 'undo'}
    <path d="M5.5 3.5L2.5 6.5l3 3" /><path d="M2.5 6.5h7a3.5 3.5 0 010 7H7" />
  {:else if name === 'redo'}
    <path d="M10.5 3.5l3 3-3 3" /><path d="M13.5 6.5h-7a3.5 3.5 0 000 7H9" />
  {:else}
    <path d="M6 3.5L10.5 8 6 12.5" />
  {/if}
</svg>

<style>
  svg {
    display: block;
  }
</style>
