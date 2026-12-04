import { upgradePrompt } from '#lib/utils/upgrade-prompt.ts';

describe('upgradePrompt', () => {
  it('names the running and the released version', () => {
    const prompt = upgradePrompt({ serverVersion: 'v3.4.2', releaseVersion: 'v3.6.0' });

    expect(prompt).toContain('from v3.4.2 to v3.6.0');
  });
});
