import { ScopeSamples } from '#lib/darkroom/scope-samples.ts';

describe('ScopeSamples', () => {
  it("takes a frame's sample with its frame's wholeness, once", () => {
    const samples = new ScopeSamples();
    samples.frame(1, false);
    expect(samples.take(1)).toEqual({ whole: false });
    expect(samples.take(1)).toBeUndefined();
  });

  it("never takes an older frame's sample after a newer one's, as a late readback would be", () => {
    const samples = new ScopeSamples();
    samples.frame(1, true);
    samples.frame(2, true);
    expect(samples.take(2)).toEqual({ whole: true });
    expect(samples.take(1)).toBeUndefined();
  });

  it("takes an older frame's sample while no newer one has come", () => {
    const samples = new ScopeSamples();
    samples.frame(1, true);
    samples.frame(2, true);
    expect(samples.take(1)).toEqual({ whole: true });
    expect(samples.take(2)).toEqual({ whole: true });
  });
});
