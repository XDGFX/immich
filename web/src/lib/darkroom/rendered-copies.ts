// Immich fork: starting the hand-started "write rendered copies" job for the folder being viewed.
import { handleError } from '#lib/utils/handle-error.ts';
import { writeFotufilmRenderedCopies } from '@immich/sdk';
import { modalManager, toastManager, type ActionItem } from '@immich/ui';
import { mdiImageSyncOutline } from '@mdi/js';
import type { MessageFormatter } from 'svelte-i18n';

/**
Writes a rendered copy beside every original of yours in `folder` and its subfolders, Lightroom edits
included, after a confirmation: it writes files into the library. Not offered at the root of the tree.
*/
export const getRenderedCopyActions = ($t: MessageFormatter, folder: string) => {
  const WriteRenderedCopies: ActionItem = {
    title: $t('darkroom_write_rendered_copies'),
    icon: mdiImageSyncOutline,
    $if: () => folder !== '',
    onAction: async () => {
      const confirmed = await modalManager.showDialog({
        title: $t('darkroom_write_rendered_copies'),
        prompt: $t('darkroom_write_rendered_copies_prompt', { values: { folder } }),
        confirmText: $t('darkroom_write_rendered_copies_confirm'),
      });
      if (!confirmed) {
        return;
      }
      try {
        await writeFotufilmRenderedCopies({ fotufilmRenderedCopiesDto: { folder } });
        toastManager.primary($t('darkroom_write_rendered_copies_started'));
      } catch (error) {
        handleError(error, $t('darkroom_write_rendered_copies_failed'));
      }
    },
  };
  return { WriteRenderedCopies };
};
