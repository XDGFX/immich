// Immich fork: the image of an original's current edit, for the edited-thumbnail job
// (MediaService.handleAssetEditThumbnailGeneration calls only this).
import { isUnedited } from '@immich/edit-model';
import { AssetType } from 'src/enum.js';
import type { FotufilmEditRepository } from 'src/repositories/fotufilm-edit.repository.js';
import type { FotufilmRenderRepository } from 'src/repositories/fotufilm-render.repository.js';

/**
immich-render's image of the current edit, recording the camera profile and the lens correction it
fell back from, if any.
Nothing for an original with no edit of ours, nor for Camera original saved as current: Immich then
shows the original, with no edited files.
*/
export const renderCurrentEdit = async (
  { edits, render }: { edits: FotufilmEditRepository; render: FotufilmRenderRepository },
  asset: { id: string; type: AssetType; originalPath: string },
): Promise<Buffer | undefined> => {
  if (asset.type !== AssetType.Image) {
    return;
  }
  const edit = await edits.getCurrent(asset.id);
  if (!edit) {
    return;
  }
  if (isUnedited(edit)) {
    await edits.setProfileFallback(asset.id, null);
    await edits.setLensFallback(asset.id, null);
    return;
  }
  const { image, profileFallback, lensFallback } = await render.render({ originalPath: asset.originalPath, edit });
  await edits.setProfileFallback(asset.id, profileFallback);
  await edits.setLensFallback(asset.id, lensFallback ?? null);
  return image;
};
