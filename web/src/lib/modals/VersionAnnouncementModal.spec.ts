import VersionAnnouncementModal from '#lib/modals/VersionAnnouncementModal.svelte';
import { upgradePrompt } from '#lib/utils/upgrade-prompt.ts';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';

describe('VersionAnnouncementModal', () => {
  it('puts the upgrade prompt for these two versions on the clipboard', async () => {
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    const versions = { serverVersion: 'v3.4.2', releaseVersion: 'v3.6.0' };
    await render(VersionAnnouncementModal, { ...versions, onClose: () => {} });

    await page.getByRole('button', { name: 'copy_upgrade_prompt' }).click();

    await vi.waitFor(() => expect(writeText).toHaveBeenCalledExactlyOnceWith(upgradePrompt(versions)));
  });
});
