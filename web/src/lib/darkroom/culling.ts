// Immich fork: Lightroom's culling keys in the filmstrip, on Immich's own ratings, favourites and
// trash. Nothing new is stored. Each action returns its undo and redo for the editor's history.
import type { StepLabel } from '#lib/darkroom/darkroom.svelte.ts';
import { trashAssetsMutation, updateAssetMutation } from '#lib/queries/asset.query.ts';
import { executeMutation } from '#lib/queries/client.ts';
import { restoreAssetsMutation } from '#lib/queries/trash.query.ts';
import type { AssetResponseDto } from '@immich/sdk';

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

export class CullFailedError extends Error {
  constructor() {
    super('The culling change was not applied');
    this.name = 'CullFailedError';
  }
}

/** Whether a mutation succeeded; the mutation cache reports a failure, and `check` keeps it out of history. */
const outcome = () => {
  let done = false;
  return {
    options: { onSuccess: () => void (done = true) },
    check: () => {
      if (!done) {
        throw new CullFailedError();
      }
    },
  };
};

export type CullResult = { label: StepLabel; undo: () => Promise<void>; redo: () => Promise<void> };

export type CullChange = Partial<{ rating: number | null; isFavorite: boolean; isTrashed: boolean }>;

/** Applies a culling action to a photo, and reports the change to `onChange` on do, undo and redo. */
export const applyCull = async (
  asset: AssetResponseDto,
  cull: Cull,
  onChange: (change: CullChange) => void,
): Promise<CullResult> => {
  const { id, originalFileName: file } = asset;
  const update = async (change: CullChange, updateAssetDto: { rating?: number | null; isFavorite?: boolean }) => {
    const { options, check } = outcome();
    await executeMutation(updateAssetMutation, [{ id, updateAssetDto }], options);
    check();
    onChange(change);
  };
  switch (cull.kind) {
    case 'rating': {
      const before = asset.exifInfo?.rating ?? null;
      const set = (rating: number | null) => update({ rating }, { rating });
      await set(cull.rating);
      return {
        label:
          cull.rating === null
            ? { key: 'darkroom_step_rating_cleared', values: { file } }
            : { key: 'darkroom_step_rated', values: { rating: cull.rating, file } },
        undo: () => set(before),
        redo: () => set(cull.rating),
      };
    }
    case 'favourite': {
      const after = !asset.isFavorite;
      const set = (isFavorite: boolean) => update({ isFavorite }, { isFavorite });
      await set(after);
      return {
        label: { key: after ? 'darkroom_step_favourite' : 'darkroom_step_not_favourite', values: { file } },
        undo: () => set(!after),
        redo: () => set(after),
      };
    }
    case 'delete': {
      const remove = async () => {
        const { options, check } = outcome();
        await executeMutation(trashAssetsMutation, [{ assetBulkDeleteDto: { ids: [id] } }], options);
        check();
        onChange({ isTrashed: true });
      };
      const bringBack = async () => {
        const { options, check } = outcome();
        await executeMutation(restoreAssetsMutation, [{ bulkIdsDto: { ids: [id] } }], options);
        check();
        onChange({ isTrashed: false });
      };
      await remove();
      return { label: { key: 'darkroom_step_trashed', values: { file } }, undo: bringBack, redo: remove };
    }
  }
};
