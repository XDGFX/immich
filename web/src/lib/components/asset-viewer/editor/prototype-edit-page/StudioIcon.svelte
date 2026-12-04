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
      | 'develop'
      | 'crop'
      | 'brush'
      | 'linear'
      | 'radial'
      | 'single'
      | 'split'
      | 'side'
      | 'before'
      | 'original'
      | 'lock'
      | 'preset'
      | 'mask'
      | 'reset'
      | 'expand'
      | 'collapse'
      | 'eye'
      | 'eraser'
      | 'plus'
      | 'eye-off';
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
  {#if name === 'eye' || name === 'eye-off'}
    <path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8 12.1 12.5 8 12.5 1.5 8 1.5 8z" /><circle cx="8" cy="8" r="2" />
    {#if name === 'eye-off'}<path d="M2.5 13.5l11-11" />{/if}
  {:else if name === 'close'}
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
  {:else if name === 'develop'}
    <path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11" /><circle cx="5.5" cy="4.5" r="1.4" fill="currentColor" /><circle
      cx="10.5"
      cy="8"
      r="1.4"
      fill="currentColor"
    /><circle cx="7" cy="11.5" r="1.4" fill="currentColor" />
  {:else if name === 'crop'}
    <path d="M4.5 1.5v10h10M1.5 4.5h10v10" />
  {:else if name === 'eraser'}
    <path d="M6 13.5h7.5" /><path d="M9.5 2.8l3.7 3.7-6.6 6.6H4.2L2.3 11.2a1 1 0 010-1.4z" /><path d="M6.2 6.1l3.7 3.7" />
  {:else if name === 'plus'}
    <path d="M8 3v10M3 8h10" />
  {:else if name === 'brush'}
    <path d="M13.5 2.5L7.5 8.5" /><path
      d="M7.5 8.5c-1-1-3-.5-3.5 1.5-.4 1.6-1.5 2-2.5 2.5 2 1.3 5 1.3 6.5-.5.9-1 .6-2.4-.5-3.5z"
    />
  {:else if name === 'linear'}
    <rect x="2" y="2" width="12" height="12" rx="2" /><path d="M2 6h12M2 10h12" stroke-dasharray="1.6 1.6" />
  {:else if name === 'radial'}
    <rect x="2" y="2" width="12" height="12" rx="2" /><circle cx="8" cy="8" r="3.2" /><circle
      cx="8"
      cy="8"
      r="5"
      stroke-dasharray="1.4 1.6"
    />
  {:else if name === 'single'}
    <rect x="2" y="3.5" width="12" height="9" rx="1.5" />
  {:else if name === 'split'}
    <rect x="2" y="3.5" width="12" height="9" rx="1.5" /><path d="M8 2v12" />
  {:else if name === 'side'}
    <rect x="1.5" y="4.5" width="5.5" height="7" rx="1" /><rect x="9" y="4.5" width="5.5" height="7" rx="1" />
  {:else if name === 'before'}
    <circle cx="8" cy="8" r="5.5" /><path d="M8 2.5a5.5 5.5 0 010 11z" fill="currentColor" stroke="none" />
  {:else if name === 'original'}
    <rect x="2" y="3.5" width="12" height="9" rx="1.5" /><path d="M2.5 11l3.5-3.5 2.5 2.5 1.5-1.5 3.5 3" />
  {:else if name === 'lock'}
    <rect x="3.5" y="7" width="9" height="6.5" rx="1.5" /><path d="M5.5 7V5a2.5 2.5 0 015 0v2" />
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
