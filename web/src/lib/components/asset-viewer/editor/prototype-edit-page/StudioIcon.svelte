<script lang="ts">
  // PROTOTYPE, throwaway (XDGFX/immich#17): the handful of icons the editor chrome needs, drawn at one
  // 1.5 px stroke so they match each other instead of whatever font supplies a glyph.
  let {
    name,
    size = 16,
  }: {
    name:
      | 'close'
      | 'undo'
      | 'redo'
      | 'chevron'
      | 'film'
      | 'geometry'
      | 'light'
      | 'colour'
      | 'detail'
      | 'grade'
      | 'preset'
      | 'mask'
      | 'reset'
      | 'expand'
      | 'collapse';
    size?: number;
  } = $props();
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
  {:else if name === 'film'}
    <rect x="3.5" y="3" width="7" height="10" rx="1" /><path d="M2.5 3h9M2.5 13h9M10.5 6.5h3v4h-3" />
  {:else if name === 'geometry'}
    <circle cx="8" cy="8" r="5.5" /><circle cx="8" cy="8" r="2.5" />
  {:else if name === 'light'}
    <circle cx="8" cy="8" r="2.8" /><path
      d="M8 1.5v1.5M8 13v1.5M1.5 8H3M13 8h1.5M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M3.4 12.6l1.1-1.1M11.5 4.5l1.1-1.1"
    />
  {:else if name === 'colour'}
    <circle cx="6" cy="6.5" r="3.5" /><circle cx="10" cy="6.5" r="3.5" /><circle cx="8" cy="10" r="3.5" />
  {:else if name === 'detail'}
    <circle cx="7" cy="7" r="4.5" /><path d="M10.4 10.4l3.6 3.6M5 7h4M7 5v4" />
  {:else if name === 'grade'}
    <circle cx="8" cy="8" r="5.5" /><path d="M8 2.5v11" /><path
      d="M8 2.5a5.5 5.5 0 010 11z"
      fill="currentColor"
      stroke="none"
      opacity="0.35"
    />
  {:else if name === 'preset'}
    <rect x="2.5" y="4.5" width="9" height="9" rx="1.5" /><path d="M5 2.5h7a1.5 1.5 0 011.5 1.5v7" />
  {:else if name === 'mask'}
    <circle cx="8" cy="8" r="5.5" stroke-dasharray="2 1.8" /><circle cx="8" cy="8" r="2" />
  {:else if name === 'reset'}
    <path d="M3 8a5 5 0 105-5H5.5" /><path d="M7 1L5 3l2 2" />
  {:else if name === 'expand'}
    <path d="M5 6l3-3 3 3M5 10l3 3 3-3" />
  {:else if name === 'collapse'}
    <path d="M5 3l3 3 3-3M5 13l3-3 3 3" />
  {:else}
    <path d="M6 3.5L10.5 8 6 12.5" />
  {/if}
</svg>

<style>
  svg {
    display: block;
  }
</style>
