// Immich fork: syncing one original's edit onto others of its shoot (FotufilmSyncController).
import { asMutation } from '#lib/queries/client.ts';
import {
  cancelFotufilmSync,
  getFotufilmSync,
  getFotufilmSyncs,
  previewFotufilmSync,
  startFotufilmSync,
  undoFotufilmSync,
} from '@immich/sdk';
import { queryOptions } from '@tanstack/svelte-query';

/** The caller's syncs that are running or undoing, or ended in the last day, newest first. */
export const getFotufilmSyncsQuery = () =>
  queryOptions({
    queryKey: ['fotufilm', 'syncs'],
    queryFn: ({ signal }) => getFotufilmSyncs({ signal }),
    staleTime: 0,
  });

export const getFotufilmSyncQuery = (id: string) =>
  queryOptions({
    queryKey: ['fotufilm', 'syncs', id],
    queryFn: ({ signal }) => getFotufilmSync({ id }, { signal }),
    staleTime: 0,
  });

/** What a sync over these originals would start from that the filmstrip cannot say: how many have only a Lightroom edit. */
export const previewFotufilmSyncQuery = (assetIds: string[]) =>
  queryOptions({
    queryKey: ['fotufilm', 'syncs', 'preview', assetIds],
    queryFn: ({ signal }) => previewFotufilmSync({ fotufilmSyncPreviewDto: { assetIds } }, { signal }),
    staleTime: 0,
  });

export const startFotufilmSyncMutation = () => asMutation(startFotufilmSync);

export const cancelFotufilmSyncMutation = () => asMutation(cancelFotufilmSync);

export const undoFotufilmSyncMutation = () => asMutation(undoFotufilmSync);
