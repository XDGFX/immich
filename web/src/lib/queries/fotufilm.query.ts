// Immich fork: the editor's edits (FotufilmController).
import { asMutation, queryClient } from '#lib/queries/client.ts';
import {
  getFotufilmCameraProfile,
  getFotufilmEdits,
  getFotufilmOriginal,
  renameFotufilmEdit,
  saveFotufilmEdit,
  seeFotufilmLightroomEdit,
  type FotufilmEditsResponseDto,
} from '@immich/sdk';
import { queryOptions } from '@tanstack/svelte-query';

export const getFotufilmEditsQuery = (assetId: string) =>
  queryOptions({
    queryKey: ['fotufilm', 'edits', assetId],
    queryFn: ({ signal }) => getFotufilmEdits({ id: assetId }, { signal }),
    staleTime: 0,
  });

/** What immich-render says of the original: its as-shot white and the camera profiles it has for it. */
export const getFotufilmOriginalQuery = (assetId: string) =>
  queryOptions({
    queryKey: ['fotufilm', 'original', assetId],
    queryFn: ({ signal }) => getFotufilmOriginal({ id: assetId }, { signal }),
    staleTime: 0,
  });

/** One of Adobe's camera profiles for the original, for the browser engine. Kept only in memory. */
export const getFotufilmCameraProfileQuery = (assetId: string, name: string) =>
  queryOptions({
    queryKey: ['fotufilm', 'camera-profile', assetId, name],
    queryFn: async ({ signal }) => {
      const profile = await getFotufilmCameraProfile({ id: assetId, name }, { signal });
      return profile.arrayBuffer();
    },
    staleTime: Infinity,
  });

const storeEdits = (edits: FotufilmEditsResponseDto, [{ id }]: [{ id: string }, ...unknown[]]) =>
  queryClient.setQueryData(getFotufilmEditsQuery(id).queryKey, edits);

/** The editor reports a refused save itself, next to the Save button, so no toast. */
export const saveFotufilmEditMutation = () =>
  asMutation(saveFotufilmEdit, { onSuccess: storeEdits, meta: { error: { toast: false } } });

export const renameFotufilmEditMutation = () => asMutation(renameFotufilmEdit, { onSuccess: storeEdits });

/** Clears a Lightroom edit's "new" mark; only the server's database remembers it. */
export const seeFotufilmLightroomEditMutation = () => asMutation(seeFotufilmLightroomEdit, { onSuccess: storeEdits });
