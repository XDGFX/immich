import {
  OriginalWriteError,
  assertWriteTarget,
  renderedCopyPathFor,
  renderedCopyTemporaryPathFor,
  sidecarPathFor,
} from 'src/services/fotufilm-files.js';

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
    expect(() => assertWriteTarget(target, original)).toThrow(OriginalWriteError);
  });

  it("allows a sidecar's temporary copy, and nothing else that merely starts like one", () => {
    const original = '/photos/2024/P1000001.RW2';
    expect(() =>
      assertWriteTarget('/photos/2024/P1000001.xmp.0b8f6a4e-3c1d-4f5e-9a2b-7c6d5e4f3a21.tmp', original),
    ).not.toThrow();
    expect(() => assertWriteTarget('/photos/2024/P1000001.RW2.tmp', original)).toThrow(OriginalWriteError);
  });

  it("allows a write to the original's sidecar", () => {
    for (const original of ['/photos/2024/P1000001.RW2', '/photos/2024/IMG_0001.JPG']) {
      expect(() => assertWriteTarget(sidecarPathFor(original), original)).not.toThrow();
    }
  });
});

describe("the fork writes only an original's own rendered copy", () => {
  const original = '/photos/2024/P1000001.RW2';

  it('allows the copy and its temporary name', () => {
    expect(() => assertWriteTarget(renderedCopyPathFor(original), original)).not.toThrow();
    expect(() =>
      assertWriteTarget(renderedCopyTemporaryPathFor(original, '0b8f6a4e-3c1d-4f5e-9a2b-7c6d5e4f3a21'), original),
    ).not.toThrow();
  });

  it.each([
    ["a raw+JPEG pair's JPEG copy", '/photos/2024/P1000001.JPG.edit.jpg'],
    ['a copy in another folder', '/photos/2025/P1000001.RW2.edit.jpg'],
    ['any other JPEG', '/photos/2024/P1000001.edit.jpg'],
  ])('refuses %s', (_, target) => {
    expect(() => assertWriteTarget(target, original)).toThrow(OriginalWriteError);
  });
});
