import { P3_TO_SRGB, engineColour, p3ToSrgb, paintEnginePixels } from '#lib/darkroom/display-pixels.ts';

describe('engine pixels where the browser has only sRGB canvases', () => {
  it('keeps white and neutral greys, and alpha', () => {
    for (const row of P3_TO_SRGB) {
      expect(row[0] + row[1] + row[2]).toBeCloseTo(1, 9);
    }
    const greys = p3ToSrgb(Uint8ClampedArray.from([0, 0, 0, 255, 128, 128, 128, 200, 255, 255, 255, 255]));
    expect([...greys]).toEqual([0, 0, 0, 255, 128, 128, 128, 200, 255, 255, 255, 255]);
  });

  it('converts rather than reads P3 as sRGB: sRGB red written in P3 comes back red; P3 green is clipped', () => {
    // CSS Color 4: color(srgb 1 0 0) is color(display-p3 0.9175 0.2003 0.1386).
    const red = p3ToSrgb(Uint8ClampedArray.from([234, 51, 35, 255]));
    expect(red[0]).toBeGreaterThanOrEqual(253);
    expect(red[1]).toBeLessThanOrEqual(3);
    expect(red[2]).toBeLessThanOrEqual(3);
    expect([...p3ToSrgb(Uint8ClampedArray.from([0, 255, 0, 255]))]).toEqual([0, 255, 0, 255]);
  });

  it('names a pixel as a CSS colour in its own space, for the browser to convert', () => {
    expect(engineColour(255, 0, 51)).toBe('color(display-p3 1.0000 0.0000 0.2000)');
    expect(engineColour(255, 0, 51, 'srgb')).toBe('color(srgb 1.0000 0.0000 0.2000)');
  });

  it('draws sRGB pixels as they are', () => {
    const canvas = document.createElement('canvas');
    paintEnginePixels(canvas, {
      pixels: Uint8ClampedArray.from([200, 100, 50, 255]),
      width: 1,
      height: 1,
      colorSpace: 'srgb',
    });

    expect([...canvas.getContext('2d')!.getImageData(0, 0, 1, 1).data]).toEqual([200, 100, 50, 255]);
  });
});
