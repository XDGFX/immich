<script lang="ts">
  import type { TimelineAsset } from '#lib/managers/timeline-manager/types.ts';
  import { autoPlayVideo } from '#lib/stores/preferences.store.ts';
  import { getAssetMediaUrl, getAssetPlaybackUrl } from '#lib/utils.ts';
  import { AssetMediaSize } from '@immich/sdk';
  import 'media-chrome/media-controller';

  interface Props {
    asset: TimelineAsset;
    videoPlayer: HTMLVideoElement | undefined;
  }

  let { asset, videoPlayer = $bindable() }: Props = $props();
</script>

<div class="bg-pink-9000 size-full">
  <media-controller id="memory-video" nohotkeys class="size-full rounded-2xl object-contain transition-all">
    <!-- svelte-ignore a11y_media_has_caption -->
    <video
      bind:this={videoPlayer}
      slot="media"
      autoplay={$autoPlayVideo}
      playsinline
      disablepictureinpicture
      class="size-full"
      src={getAssetPlaybackUrl({ id: asset.id })}
      poster={getAssetMediaUrl({ id: asset.id, size: AssetMediaSize.Preview, cacheKey: asset.thumbhash })}
      draggable="false"
    ></video>
  </media-controller>
</div>
