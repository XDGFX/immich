import { previewProfile } from '#lib/darkroom/camera-profile.ts';

describe('previewProfile', () => {
  it('renders Camera default for an edit that wants it, with nothing to say', () => {
    expect(previewProfile(null, { available: [], engine: true })).toEqual({ render: null, fallback: null });
  });

  it("renders the edit's profile when immich-render has it and the engine can", () => {
    expect(previewProfile('Adobe Standard', { available: ['Adobe Standard'], engine: true })).toEqual({
      render: 'Adobe Standard',
      fallback: null,
    });
  });

  it.each([
    ['no profiles folder', { available: [], engine: true }, 'unavailable'],
    ['immich-render unreachable', { available: null, engine: true }, 'unreachable'],
    ['a version-2 bundle', { available: ['Adobe Standard'], engine: false }, 'engine'],
    ['a profile that failed to load', { available: ['Adobe Standard'], engine: true, failed: true }, 'failed'],
  ] as const)('falls back to Camera default, and says so, with %s', (_, context, reason) => {
    expect(previewProfile('Adobe Standard', context)).toEqual({ render: null, fallback: reason });
  });
});
