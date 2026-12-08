<script lang="ts">
  // Immich fork: the open original's shoot, by default its folder in the library (GLOSSARY), as a
  // strip of frames showing each one's rating, favourite and trash. Every original in the folder is
  // shown. Culling keys act on the open frame (Darkroom.svelte). Frames are selected as in
  // Lightroom's filmstrip; the open photo is a sync's source and the other selected frames its targets.
  import {
    RATED_AT_LEAST,
    SELECT_PICKS,
    clickFrame,
    keepInStrip,
    pickFrames,
    selectOnly,
    type FilmstripSelection,
    type SelectPick,
  } from '#lib/darkroom/filmstrip-selection.ts';
  import { queryClient } from '#lib/queries/client.ts';
  import { getAssetsByOriginalPathQuery } from '#lib/queries/view.query.ts';
  import { getAssetMediaUrl } from '#lib/utils.ts';
  import { AssetMediaSize, AssetTypeEnum, type AssetResponseDto, type FotufilmSyncTargetState } from '@immich/sdk';
  import { mdiAlertCircleOutline, mdiCheck, mdiChevronDown, mdiHeart, mdiStar } from '@mdi/js';
  import { untrack } from 'svelte';
  import { t } from 'svelte-i18n';
  import DarkroomIcon from './DarkroomIcon.svelte';

  let {
    asset,
    frames = $bindable([]),
    selection = $bindable(),
    progress,
    canSync,
    onselect,
    onsync,
  }: {
    asset: AssetResponseDto;
    frames: AssetResponseDto[];
    selection: FilmstripSelection;
    /** Each target's state in the sync shown. */
    progress: ReadonlyMap<string, FotufilmSyncTargetState>;
    /** Whether Sync… can start: some target selected and no sync running. */
    canSync: boolean;
    onselect: (asset: AssetResponseDto) => void;
    onsync: () => void;
  } = $props();

  let menuOpen = $state(false);

  /** The folder the open original sits in, as Immich's folder view takes it. */
  const folderOf = () => asset.originalPath.slice(0, asset.originalPath.lastIndexOf('/'));

  const load = async (folder: string) => {
    const assets = await queryClient.fetchQuery({ ...getAssetsByOriginalPathQuery(folder), staleTime: 0 });
    const photos = assets.filter((item) => item.type === AssetTypeEnum.Image);
    const open = untrack(() => asset);
    frames = photos.some((item) => item.id === open.id) ? photos : [open, ...photos];
  };

  let loadedFolder: string | undefined;
  $effect(() => {
    const folder = folderOf();
    if (folder === loadedFolder) {
      return;
    }
    loadedFolder = folder;
    void load(folder);
  });

  /** Fetches the shoot again: after a sync, its frames' thumbnails and edited marks have changed. */
  export const reload = () => load(folderOf());

  const order = $derived(frames.map((frame) => frame.id));

  // Frames that left the strip leave the selection; moving to a photo not selected selects only it.
  $effect(() => {
    const next = keepInStrip(
      untrack(() => selection),
      order,
      asset.id,
    );
    if (next !== untrack(() => selection)) {
      selection = next;
    }
  });

  const click = (frame: AssetResponseDto, event: MouseEvent) => {
    const toggle = event.metaKey || event.ctrlKey;
    const range = event.shiftKey;
    if (!toggle && !range) {
      selection = selectOnly(frame.id);
      onselect(frame);
      return;
    }
    // The open photo stays selected: it is the source.
    if (toggle && frame.id === asset.id) {
      return;
    }
    selection = clickFrame(selection, frame.id, { toggle, range }, order);
  };

  const pick = (choice: SelectPick) => {
    selection = pickFrames(selection, frames, choice, asset.id);
    menuOpen = false;
  };

  const thumbnail = (photo: AssetResponseDto) =>
    getAssetMediaUrl({ id: photo.id, size: AssetMediaSize.Thumbnail, cacheKey: photo.thumbhash });
</script>

<svelte:window
  onpointerdown={(event) => menuOpen && !(event.target as Element).closest('.menu-wrap') && (menuOpen = false)}
  onkeydown={(event) => {
    // Escape closes the menu, and only the menu: the darkroom leaves an open menu's Escape to it.
    if (menuOpen && event.key === 'Escape') {
      menuOpen = false;
    }
  }}
/>

<div class="strip-head">
  <span class="count" data-testid="darkroom-selected-count" data-count={selection.ids.size}
    >{$t('darkroom_sync_selected', { values: { count: selection.ids.size } })}</span
  >
  <div class="menu-wrap">
    <button
      type="button"
      class="link"
      data-testid="darkroom-select-menu"
      aria-haspopup="menu"
      aria-expanded={menuOpen}
      onclick={() => (menuOpen = !menuOpen)}
      >{$t('darkroom_sync_select')}<DarkroomIcon path={mdiChevronDown} size={14} /></button
    >
    {#if menuOpen}
      <div class="menu" role="menu" data-own-escape>
        {#each SELECT_PICKS as choice (choice)}
          <button type="button" role="menuitem" data-pick={choice} onclick={() => pick(choice)}>
            {$t('darkroom_sync_select_pick', { values: { pick: choice, stars: RATED_AT_LEAST } })}
            {#if choice === 'all'}<kbd>⌘A</kbd>{/if}
          </button>
        {/each}
      </div>
    {/if}
  </div>
  <span class="spacer"></span>
  <button
    type="button"
    class="sync"
    data-testid="darkroom-sync"
    disabled={!canSync}
    title={canSync ? undefined : $t('darkroom_sync_needs_selection')}
    onclick={onsync}>{$t('darkroom_sync')}<kbd>⇧⌘S</kbd></button
  >
</div>

<div
  class="filmstrip"
  data-testid="darkroom-filmstrip"
  role="listbox"
  aria-multiselectable="true"
  aria-label={$t('darkroom_shoot')}
>
  {#each frames as frame (frame.id)}
    <button
      type="button"
      role="option"
      class="frame"
      class:current={frame.id === asset.id}
      class:selected={selection.ids.has(frame.id)}
      class:trashed={frame.isTrashed}
      aria-selected={selection.ids.has(frame.id)}
      aria-current={frame.id === asset.id}
      aria-label={frame.originalFileName}
      data-asset={frame.id}
      data-rating={frame.exifInfo?.rating ?? 0}
      data-favourite={frame.isFavorite}
      data-trashed={frame.isTrashed}
      data-edited={frame.isEdited}
      data-sync={progress.get(frame.id)}
      onclick={(event) => click(frame, event)}
    >
      <img src={thumbnail(frame)} alt="" draggable="false" />
      {#if progress.get(frame.id)}
        {const targetState = progress.get(frame.id)!}
        <span class="sync-state {targetState}" title={$t('darkroom_sync_state', { values: { state: targetState } })}>
          {#if targetState === 'done'}<DarkroomIcon
              path={mdiCheck}
              size={12}
            />{:else if targetState === 'failed'}<DarkroomIcon path={mdiAlertCircleOutline} size={12} />{/if}
        </span>
      {/if}
      <span class="marks">
        {#if frame.isFavorite}<span class="favourite"><DarkroomIcon path={mdiHeart} size={11} /></span>{/if}
        {#if frame.exifInfo?.rating && frame.exifInfo.rating > 0}
          <span class="stars">
            {#each { length: frame.exifInfo.rating } as _, index (index)}<DarkroomIcon path={mdiStar} size={9} />{/each}
          </span>
        {/if}
      </span>
    </button>
  {/each}
</div>

<style>
  .strip-head {
    display: flex;
    align-items: center;
    gap: 14px;
    padding: 8px var(--pad) 0;
    border-top: 1px solid var(--line);
    font-size: 12.5px;
  }
  .count {
    color: var(--muted);
  }
  .spacer {
    flex: 1;
  }
  .link {
    display: flex;
    align-items: center;
    gap: 2px;
    color: var(--muted) !important;
  }
  .link:hover {
    color: var(--ink) !important;
  }
  /* The strip sits in a fold that clips overflow, so the choices open in the row, not over it. */
  .menu-wrap {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .menu {
    display: flex;
    gap: 2px;
    padding: 2px;
    background: var(--raised);
    border: 1px solid var(--line-strong);
    border-radius: var(--r-md);
    animation: arrive var(--t-fade) var(--ease-out);
  }
  @keyframes arrive {
    from {
      opacity: 0;
    }
  }
  .menu button {
    display: flex;
    align-items: center;
    padding: 2px 8px;
    border-radius: var(--r-sm);
  }
  .menu button:hover {
    background: var(--line);
  }
  kbd {
    margin-left: 6px;
    color: var(--muted);
    font-family: inherit;
    font-size: 11px;
  }
  .sync {
    padding: 3px 12px;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-md);
  }
  .sync:disabled {
    opacity: 0.4;
  }
  .filmstrip {
    display: flex;
    gap: 8px;
    padding: 8px var(--pad) 12px;
    overflow-x: auto;
    scrollbar-width: thin;
    scrollbar-color: var(--line-strong) transparent;
  }
  .frame {
    position: relative;
    flex: 0 0 auto;
    height: 64px;
    aspect-ratio: 3 / 2;
    border-radius: var(--r-sm);
    opacity: 0.55;
    transition: opacity var(--t-fade) ease-out;
  }
  .frame:hover {
    opacity: 0.85;
  }
  .frame.selected {
    opacity: 0.9;
    box-shadow: 0 0 0 1px var(--muted);
  }
  .frame.current {
    opacity: 1;
    box-shadow: 0 0 0 1px var(--ink);
  }
  .frame.trashed {
    opacity: 0.2;
  }
  img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    border-radius: var(--r-sm);
  }
  .sync-state {
    position: absolute;
    top: 4px;
    right: 4px;
    display: grid;
    place-items: center;
    width: 16px;
    height: 16px;
    border-radius: 50%;
    background: rgb(0 0 0 / 0.7);
    color: var(--ink);
  }
  .sync-state.queued::after {
    content: '';
    width: 4px;
    height: 4px;
    border-radius: 50%;
    background: var(--muted);
  }
  .sync-state.rendering {
    border: 1.5px solid var(--line-strong);
    border-top-color: var(--accent);
    animation: spin 0.9s linear infinite;
  }
  .sync-state.failed {
    color: var(--accent);
  }
  @keyframes spin {
    to {
      transform: rotate(1turn);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .sync-state.rendering {
      animation: none;
    }
  }
  .marks {
    position: absolute;
    left: 4px;
    right: 4px;
    bottom: 3px;
    display: flex;
    justify-content: space-between;
    color: var(--ink);
    filter: drop-shadow(0 0 2px rgb(0 0 0 / 0.8));
  }
  .favourite {
    color: var(--accent);
  }
  .stars {
    display: flex;
    margin-left: auto;
  }
</style>
