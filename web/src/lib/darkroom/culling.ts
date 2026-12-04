// Immich fork: Lightroom's culling keys in the filmstrip, on Immich's own ratings, favourites and
// trash. Nothing new is stored. Each action returns its undo and redo for the editor's history.
import { deleteAssets, restoreAssets, updateAsset, type AssetResponseDto } from '@immich/sdk';

export type Cull = { kind: 'rating'; rating: number | null } | { kind: 'favourite' } | { kind: 'delete' };

/** 0 clears the rating and 1–5 set it, P toggles favourite, X moves the photo to the trash. */
export const cullForKey = (key: string): Cull | undefined => {
  if (/^[0-5]$/.test(key)) {
    const rating = Number(key);
    return { kind: 'rating', rating: rating === 0 ? null : rating };
  }
  switch (key.toLowerCase()) {
    case 'p': {
      return { kind: 'favourite' };
    }
    case 'x': {
      return { kind: 'delete' };
    }
  }
};

export type CullResult = {
  label: string;
  undo: () => Promise<void>;
  redo: () => Promise<void>;
};

const setRating = (id: string, rating: number | null) => updateAsset({ id, updateAssetDto: { rating } }).then(() => {});
const setFavourite = (id: string, isFavorite: boolean) =>
  updateAsset({ id, updateAssetDto: { isFavorite } }).then(() => {});
const trash = (id: string) => deleteAssets({ assetBulkDeleteDto: { ids: [id] } });
const restore = (id: string) => restoreAssets({ bulkIdsDto: { ids: [id] } }).then(() => {});

/** Applies a culling action to a photo, and reports the change to `onChange` on do, undo and redo. */
export const applyCull = async (
  asset: AssetResponseDto,
  cull: Cull,
  onChange: (change: Partial<{ rating: number | null; isFavorite: boolean; isTrashed: boolean }>) => void,
): Promise<CullResult> => {
  const { id } = asset;
  switch (cull.kind) {
    case 'rating': {
      const before = asset.exifInfo?.rating ?? null;
      const set = async (rating: number | null) => {
        await setRating(id, rating);
        onChange({ rating });
      };
      await set(cull.rating);
      return {
        label: cull.rating === null ? 'Rating cleared' : `Rated ${cull.rating}`,
        undo: () => set(before),
        redo: () => set(cull.rating),
      };
    }
    case 'favourite': {
      const after = !asset.isFavorite;
      const set = async (isFavorite: boolean) => {
        await setFavourite(id, isFavorite);
        onChange({ isFavorite });
      };
      await set(after);
      return { label: after ? 'Favourite' : 'Not favourite', undo: () => set(!after), redo: () => set(after) };
    }
    case 'delete': {
      const remove = async () => {
        await trash(id);
        onChange({ isTrashed: true });
      };
      const bringBack = async () => {
        await restore(id);
        onChange({ isTrashed: false });
      };
      await remove();
      return { label: 'Moved to trash', undo: bringBack, redo: remove };
    }
  }
};
