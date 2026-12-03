// PROTOTYPE, throwaway (XDGFX/immich#9): unedited image URLs for the fake previews.
import { getAssetMediaUrl } from '#lib/utils.ts';
import { AssetMediaSize, type AssetResponseDto } from '@immich/sdk';

export const previewUrl = (asset: AssetResponseDto) =>
  getAssetMediaUrl({ id: asset.id, size: AssetMediaSize.Preview, cacheKey: asset.thumbhash, edited: false });

export const thumbUrl = (asset: AssetResponseDto) =>
  getAssetMediaUrl({ id: asset.id, size: AssetMediaSize.Thumbnail, cacheKey: asset.thumbhash, edited: false });
