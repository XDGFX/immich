<script lang="ts">
  // Immich fork: the open photo through another edit, small (a stock in the film browser, a preset in
  // the presets panel). Until it is rendered, and when there is no engine, a quiet placeholder.
  import { thumbnails } from '#lib/darkroom/thumbnails.ts';
  import type { Edit } from '@immich/edit-model';

  /** Edits that keep changing (a slider dragged) are rendered once they settle. */
  const SETTLE_MS = 250;

  let { assetId, edit }: { assetId: string; edit: Edit } = $props();

  let src = $state<string>();
  let failed = $state(false);

  $effect(() => {
    const wanted = $state.snapshot(edit) as Edit;
    const photo = assetId;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      thumbnails
        .get(photo, wanted, controller.signal)
        .then((url) => {
          src = url;
          failed = false;
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            failed = true;
          }
        });
    }, SETTLE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  });
</script>

<span class="thumb" data-thumb={src ? 'ready' : failed ? 'none' : 'pending'}>
  {#if src}<img {src} alt="" draggable="false" />{/if}
</span>

<style>
  .thumb {
    display: block;
    aspect-ratio: 3 / 2;
    overflow: hidden;
    border-radius: var(--r-sm);
    background: var(--raised);
    box-shadow: 0 0 0 1px var(--line);
    transition: box-shadow var(--t-fade) ease-out;
  }
  .thumb[data-thumb='pending'] {
    position: relative;
    animation: breathe 1.6s ease-in-out infinite;
  }
  /* A small turning ring, so a thumbnail still rendering does not read as an empty frame. */
  .thumb[data-thumb='pending']::after {
    content: '';
    position: absolute;
    inset: 50% auto auto 50%;
    width: 14px;
    height: 14px;
    margin: -7px 0 0 -7px;
    border: 2px solid var(--line-strong);
    border-top-color: var(--muted);
    border-radius: 50%;
    animation: turn 0.9s linear infinite;
  }
  @keyframes turn {
    to {
      transform: rotate(1turn);
    }
  }
  @keyframes breathe {
    50% {
      opacity: 0.6;
    }
  }
  img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    animation: arrive var(--t-fade) ease-out;
  }
  @keyframes arrive {
    from {
      opacity: 0;
    }
  }
</style>
