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

  it("allows a write to the original's sidecar", () => {
    for (const original of ['/photos/2024/P1000001.RW2', '/photos/2024/IMG_0001.JPG']) {
      expect(() => assertSidecarTarget(sidecarPathFor(original), original)).not.toThrow();
    }
  });
});
