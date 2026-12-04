<script lang="ts">
  import FormatMessage from '#lib/elements/FormatMessage.svelte';
  import { copyToClipboard } from '#lib/utils.ts';
  import { upgradePrompt } from '#lib/utils/upgrade-prompt.ts';
  import { BasicModal, Button } from '@immich/ui';
  import { t } from 'svelte-i18n';

  type Props = {
    serverVersion: string;
    releaseVersion: string;
    onClose: () => void;
  };

  const { serverVersion, releaseVersion, onClose }: Props = $props();
</script>

<BasicModal
  size="small"
  title="🎉 {$t('new_version_available')}"
  closeText={$t('acknowledge')}
  closeColor="primary"
  {onClose}
  icon={false}
>
  <FormatMessage key="version_announcement_message">
    {#snippet children({ tag, message })}
      {#if tag === 'link'}
        <span class="font-medium underline">
          <a href="https://github.com/immich-app/immich/releases/latest" target="_blank" rel="noopener noreferrer">
            {message}
          </a>
        </span>
      {:else if tag === 'code'}
        <code>{message}</code>
      {/if}
    {/snippet}
  </FormatMessage>

  <div class="mt-4 font-medium">{$t('version_announcement_closing')}</div>

  <div class="font-sm mt-8">
    <code>{$t('server_version')}: {serverVersion}</code>
    <br />
    <code>{$t('latest_version')}: {releaseVersion}</code>
  </div>

  <!-- Immich fork: upgrading is a choice made with an agent's assessment, not an automated rebase. -->
  <div class="mt-6">
    <Button
      size="small"
      variant="outline"
      onclick={() => copyToClipboard(upgradePrompt({ serverVersion, releaseVersion }))}
    >
      {$t('copy_upgrade_prompt')}
    </Button>
  </div>
</BasicModal>
