// Immich fork: the caller's presets and the film makers' logos (FotufilmPresetController).
import { asMutation, queryClient } from '#lib/queries/client.ts';
import { makerSlug } from '@immich/edit-model';
import {
  createFotufilmPreset,
  deleteFotufilmPreset,
  getBaseUrl,
  getFotufilmPresets,
  updateFotufilmPreset,
} from '@immich/sdk';
import { queryOptions } from '@tanstack/svelte-query';

export const fotufilmPresetsKey = ['fotufilm', 'presets'] as const;

export const getFotufilmPresetsQuery = () =>
  queryOptions({
    queryKey: fotufilmPresetsKey,
    queryFn: ({ signal }) => getFotufilmPresets({ signal }),
  });

const refresh = () => queryClient.invalidateQueries({ queryKey: fotufilmPresetsKey });

export const createFotufilmPresetMutation = () => asMutation(createFotufilmPreset, { onSuccess: refresh });

/** Making one preset the default unsets the last one on the server, so the whole list is fetched again. */
export const updateFotufilmPresetMutation = () => asMutation(updateFotufilmPreset, { onSuccess: refresh });

export const deleteFotufilmPresetMutation = () => asMutation(deleteFotufilmPreset, { onSuccess: refresh });

/** A maker's logo, served from the server's private folder; a maker without one answers 404. */
export const makerLogoUrl = (maker: string) =>
  `${getBaseUrl()}/fotufilm/maker-logos/${encodeURIComponent(makerSlug(maker))}`;
