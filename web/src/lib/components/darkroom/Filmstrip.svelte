<script lang="ts">
  // Immich fork: the open photo's shoot (its day) as a strip of frames, with each frame's rating,
  // favourite and trash showing. Culling keys act on the open frame (Darkroom.svelte).
  import { getAssetMediaUrl } from '#lib/utils.ts';
  import { AssetMediaSize, AssetOrder, AssetTypeEnum, searchAssets, type AssetResponseDto } from '@immich/sdk';
  import { mdiHeart, mdiStar } from '@mdi/js';
  import DarkroomIcon from './DarkroomIcon.svelte';

  let {
    asset,
    frames = $bindable([]),
    onselect,
  }: {
    asset: AssetResponseDto;
    frames: AssetResponseDto[];
    onselect: (asset: AssetResponseDto) => void;
  } = $props();

  /** A shoot is a day: the photos taken on the open photo's local date. */
  const dayOf = (photo: AssetResponseDto) => photo.localDateTime.slice(0, 10);

  let loadedDay: string | undefined;
  $effect(() => {
    const day = dayOf(asset);
    if (day === loadedDay) {
      return;
    }
    loadedDay = day;
    void (async () => {
      const { assets } = await searchAssets({
        metadataSearchDto: {
          takenAfter: `${day}T00:00:00.000Z`,
          takenBefore: `${day}T23:59:59.999Z`,
          order: AssetOrder.Asc,
          withExif: true,
          size: 1000,
        },
      });
      const photos = assets.items.filter((item) => item.type === AssetTypeEnum.Image);
      frames = [...(photos.some((item) => item.id === asset.id) ? photos : [asset, ...photos])].sort((a, b) =>
        a.localDateTime.localeCompare(b.localDateTime),
      );
    })();
  });

  const thumbnail = (photo: AssetResponseDto) =>
    getAssetMediaUrl({ id: photo.id, size: AssetMediaSize.Thumbnail, cacheKey: photo.thumbhash });
</script>

<div class="filmstrip" data-testid="darkroom-filmstrip" role="listbox" aria-label="Shoot">
  {#each frames as frame (frame.id)}
    <button
      type="button"
      role="option"
      class="frame"
      class:current={frame.id === asset.id}
      class:trashed={frame.isTrashed}
      aria-selected={frame.id === asset.id}
      aria-label={frame.originalFileName}
      data-asset={frame.id}
      data-rating={frame.exifInfo?.rating ?? 0}
      data-favourite={frame.isFavorite}
      data-trashed={frame.isTrashed}
      onclick={() => onselect(frame)}
    >
      <img src={thumbnail(frame)} alt="" draggable="false" />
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
  .filmstrip {
    display: flex;
    gap: 8px;
    padding: 10px var(--pad) 12px;
    overflow-x: auto;
    border-top: 1px solid var(--line);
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
