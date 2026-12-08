<script lang="ts">
  // Immich fork: asked before the darkroom leaves a photo with an unsaved edit (closed, Escape, the
  // arrow keys, the filmstrip): save it, discard it, or stay.
  import { Button, HStack, Modal, ModalBody, ModalFooter, Text } from '@immich/ui';
  import { mdiContentSaveAlertOutline } from '@mdi/js';
  import { t } from 'svelte-i18n';

  export type UnsavedChoice = 'save' | 'discard';

  type Props = {
    /** No choice (Cancel, Escape, the close button) stays on the photo. */
    onClose: (choice?: UnsavedChoice) => void;
  };

  let { onClose }: Props = $props();
</script>

<Modal title={$t('darkroom_unsaved_title')} icon={mdiContentSaveAlertOutline} onClose={() => onClose()} size="small">
  <ModalBody>
    <Text size="small">{$t('darkroom_unsaved_prompt')}</Text>
  </ModalBody>

  <ModalFooter>
    <HStack fullWidth>
      <Button shape="round" color="secondary" fullWidth onclick={() => onClose()}>{$t('cancel')}</Button>
      <Button shape="round" color="danger" fullWidth onclick={() => onClose('discard')}
        >{$t('darkroom_unsaved_discard')}</Button
      >
      <Button shape="round" fullWidth onclick={() => onClose('save')}>{$t('save')}</Button>
    </HStack>
  </ModalFooter>
</Modal>
