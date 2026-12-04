<script lang="ts">
  // PROTOTYPE, throwaway: "How do you pick a shoot and sync an edit?" (XDGFX/immich#10)
  // One original of the shoot: its fake edit as a CSS filter, an "edited" dot, and the
  // sync job's state (queued, rendering, done) when it is a target.
  import type { AssetResponseDto } from '@immich/sdk';
  import { thumbUrl } from './media.ts';
  import { isEdited, job, shoot, tileFilter } from './sync-state.svelte.ts';

  let {
    asset,
    selected = false,
    active = false,
    preview,
    width = '96px',
    height = '64px',
    onclick,
    onpointerdown,
  }: {
    asset: AssetResponseDto;
    selected?: boolean;
    active?: boolean;
    /** Filter to show instead of the asset's own edit: the synced look, before applying. */
    preview?: string;
    width?: string;
    height?: string;
    onclick?: (e: MouseEvent) => void;
    onpointerdown?: (e: PointerEvent) => void;
  } = $props();

  const source = $derived(asset.id === shoot.sourceId);
  const jobState = $derived(job.tileState(asset.id));
  const stars = $derived(shoot.rating(asset));
</script>

<button
  type="button"
  class="tile"
  class:selected
  class:active
  class:source
  data-id={asset.id}
  style:width
  style:height
  title={asset.originalFileName}
  {onclick}
  {onpointerdown}
>
  <img src={thumbUrl(asset)} alt="" draggable="false" style:filter={preview ?? tileFilter(asset.id)} />
  {#if source}<span class="pin">source</span>{/if}
  {#if preview && !source}<span class="pin preview">preview</span>{/if}
  {#if isEdited(asset.id)}<span class="dot" title="Edited"></span>{/if}
  {#if asset.isFavorite || stars}
    <span class="meta">{asset.isFavorite ? '♥' : ''}{stars ? '★'.repeat(stars) : ''}</span>
  {/if}
  {#if jobState === 'queued'}
    <span class="state queued" title="Queued"></span>
  {:else if jobState === 'rendering'}
    <span class="state spin" title="Rendering"></span>
  {:else if jobState === 'done'}
    <span class="state tick" title="Synced">✓</span>
  {/if}
</button>

<style>
  .tile {
    position: relative;
    flex: 0 0 auto;
    display: block;
    opacity: 0.6;
    outline-offset: -1px;
  }
  .tile.selected {
    opacity: 1;
    outline: 2px solid var(--muted);
  }
  .tile.active {
    opacity: 1;
    outline: 2px solid var(--ink);
  }
  .tile.source {
    opacity: 1;
    outline: 2px solid var(--safe);
  }
  img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }
  .pin {
    position: absolute;
    left: 0;
    top: 0;
    padding: 0 4px;
    font-family: 'Alegreya Sans SC', sans-serif;
    font-size: 11px;
    background: var(--safe);
    color: var(--ink);
  }
  .pin.preview {
    background: rgb(26 24 22 / 0.85);
  }
  .dot {
    position: absolute;
    right: 4px;
    top: 4px;
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: #d9a426;
    box-shadow: 0 0 0 1px rgb(0 0 0 / 0.6);
  }
  .meta {
    position: absolute;
    left: 3px;
    bottom: 1px;
    font-size: 9px;
    color: #f2d27a;
    text-shadow: 0 0 2px #000;
  }
  .state {
    position: absolute;
    right: 3px;
    bottom: 3px;
    display: grid;
    place-items: center;
    width: 14px;
    height: 14px;
    border-radius: 50%;
    font-size: 10px;
    line-height: 1;
  }
  .queued {
    border: 1px dashed var(--muted);
    background: rgb(0 0 0 / 0.5);
  }
  .spin {
    border: 2px solid rgb(239 230 216 / 0.25);
    border-top-color: var(--ink);
    animation: spin 0.6s linear infinite;
  }
  .tick {
    background: var(--safe);
    color: var(--ink);
  }
  @keyframes spin {
    to {
      transform: rotate(1turn);
    }
  }
</style>
