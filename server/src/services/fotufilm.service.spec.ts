import { OriginalWriteError, assertSidecarTarget, sidecarPathFor } from 'src/services/fotufilm.service.js';

describe('the fork never writes to an original', () => {
  it.each([
    ['the original itself', '/photos/2024/P1000001.RW2', '/photos/2024/P1000001.RW2'],
    [
      "another file that is not a sidecar, such as a raw+JPEG pair's JPEG",
      '/photos/2024/P1000001.JPG',
      '/photos/2024/P1000001.RW2',
    ],
    ['an original whose name differs only in case', '/photos/2024/p1000001.rw2', '/photos/2024/P1000001.RW2'],
  ])('refuses a write to %s', (_, target, original) => {
    expect(() => assertSidecarTarget(target, original)).toThrow(OriginalWriteError);
  });

  it("allows a sidecar's temporary copy, and nothing else that merely starts like one", () => {
    const original = '/photos/2024/P1000001.RW2';
    expect(() =>
      assertSidecarTarget('/photos/2024/P1000001.xmp.0b8f6a4e-3c1d-4f5e-9a2b-7c6d5e4f3a21.tmp', original),
    ).not.toThrow();
    expect(() => assertSidecarTarget('/photos/2024/P1000001.RW2.tmp', original)).toThrow(OriginalWriteError);
  });

  it("allows a write to the original's sidecar", () => {
    for (const original of ['/photos/2024/P1000001.RW2', '/photos/2024/IMG_0001.JPG']) {
      expect(() => assertSidecarTarget(sidecarPathFor(original), original)).not.toThrow();
    }
  });
});
