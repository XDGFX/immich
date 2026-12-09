import { FrameVersions } from '#lib/darkroom/frame-versions.ts';

describe('FrameVersions', () => {
  it('numbers each request after the last', () => {
    const versions = new FrameVersions();
    expect([versions.next(), versions.next(), versions.next()]).toEqual([1, 2, 3]);
  });

  it('draws a frame only if its edit is newer than the last drawn: an older one is refused', () => {
    const versions = new FrameVersions();
    const [first, second, third] = [versions.next(), versions.next(), versions.next()];
    expect(versions.draw(second)).toBe(true);
    expect(versions.draw(first)).toBe(false);
    expect(versions.draw(second)).toBe(false);
    expect(versions.draw(third)).toBe(true);
  });
});
