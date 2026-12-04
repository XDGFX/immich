import { asMutation } from '#lib/queries/client.ts';
import { deleteAssets, updateAsset } from '@immich/sdk';

export const updateAssetMutation = () =>
  asMutation(updateAsset, { meta: { error: { toast: 'errors.cant_apply_changes' } } });

export const trashAssetsMutation = () =>
  asMutation(deleteAssets, { meta: { error: { toast: 'errors.unable_to_trash_asset' } } });
