import { clipping, formatShare, histogram } from '#lib/darkroom/scopes.ts';

const image = (...rgb: [number, number, number][]) => ({
  pixels: new Uint8ClampedArray(rgb.flatMap(([r, g, b]) => [r, g, b, 255])),
  width: rgb.length,
  height: 1,
});

describe('scopes', () => {
  it('counts a pixel as clipped when any one channel is at the end of its range', () => {
    const pixels = image([0, 40, 40], [40, 40, 40], [40, 255, 40], [255, 255, 255]);

    expect(clipping(pixels)).toEqual({ shadows: 0.25, highlights: 0.5 });
  });

  it('bins each channel by value', () => {
    const [red, green, blue] = histogram(image([10, 20, 30], [10, 20, 31]));

    expect([red[10], green[20], blue[30], blue[31]]).toEqual([2, 2, 1, 1]);
  });

  it('reads a trace of clipping as under a tenth of a percent rather than none', () => {
    expect([formatShare(0), formatShare(0.0004), formatShare(0.0123)]).toEqual(['0%', '<0.1%', '1.2%']);
  });
});
