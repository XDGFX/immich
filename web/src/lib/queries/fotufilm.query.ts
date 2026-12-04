// Immich fork: the editor's edits (FotufilmController).
import { asMutation, queryClient } from '#lib/queries/client.ts';
import { getFotufilmEdits, saveFotufilmEdit } from '@immich/sdk';
import { queryOptions } from '@tanstack/svelte-query';

export const getFotufilmEditsQuery = (assetId: string) =>
  queryOptions({
    queryKey: ['fotufilm', 'edits', assetId],
    queryFn: ({ signal }) => getFotufilmEdits({ id: assetId }, { signal }),
    staleTime: 0,
  });

/** The editor reports a refused save itself, next to the Save button, so no toast. */
export const saveFotufilmEditMutation = () =>
  asMutation(saveFotufilmEdit, {
    onSuccess: (edits, [{ id }]) => queryClient.setQueryData(getFotufilmEditsQuery(id).queryKey, edits),
    meta: { error: { toast: false } },
  });
