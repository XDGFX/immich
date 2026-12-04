<script lang="ts">
  // PROTOTYPE, throwaway (XDGFX/immich#26): the photo's lens at the top of the Lens panel, drawn at
  // the focal length the photo was taken at, with its name and the correction profile it uses.
  import LensIcon from './LensIcon.svelte';
  import type { Lens } from './lens-icons.ts';
  import { lensUi } from './lens-ui.svelte.ts';

  let { lens, focal, fNumber }: { lens: Lens; focal?: number; fNumber?: number } = $props();

  const zoom = $derived(lens.focal[0] !== lens.focal[1]);
  const at = $derived(
    [zoom && focal ? `${Math.round(focal)} mm` : null, fNumber ? `f/${fNumber}` : null].filter(Boolean).join(' · '),
  );
</script>

<div class="current">
  <span class="icon"><LensIcon {lens} {focal} scale={0.95} detail={lensUi.detail} /></span>
  <span class="id">
    <span class="name">{lens.short}</span>
    <span class="maker">{lens.maker} · {lens.mount}</span>
    {#if at}<span class="at">{at}</span>{/if}
  </span>
</div>

<style>
  .current {
    display: flex;
    align-items: center;
    gap: 16px;
    margin: 2px 0 18px;
    color: var(--ink);
  }
  .icon {
    flex: none;
    color: var(--muted);
  }
  .id {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }
  .name {
    font-size: var(--body-size);
    font-weight: 500;
  }
  .maker,
  .at {
    font-size: 12px;
    color: var(--muted);
    font-variant-numeric: tabular-nums;
  }
</style>
