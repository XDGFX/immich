import { asMutation } from '#lib/queries/client.ts';
import { restoreAssets } from '@immich/sdk';

export const restoreAssetsMutation = () =>
  asMutation(restoreAssets, { meta: { error: { toast: 'errors.unable_to_restore_assets' } } });
