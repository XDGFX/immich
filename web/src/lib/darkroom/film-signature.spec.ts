import { engineColour } from '#lib/darkroom/display-pixels.ts';
import { PATCHES, RAMP_STEPS, SIGNATURE_SIZE, readSignature, signaturePixels } from '#lib/darkroom/film-signature.ts';

describe('film signature', () => {
  it('reads back the six patches and the ramp from an image laid out as the source is', () => {
    const { width, height } = SIGNATURE_SIZE;
    const { pixels } = signaturePixels();

    const signature = readSignature({ pixels, width, height });

    expect(signature.patches).toEqual(PATCHES.map(([r, g, b]) => engineColour(r, g, b)));
    expect(signature.ramp).toHaveLength(RAMP_STEPS);
    expect(signature.ramp.at(0)).toBe(engineColour(0, 0, 0));
    expect(signature.ramp.at(-1)).toBe(engineColour(255, 255, 255));
  });

  it('names the patches in the colour space the rendering is in', () => {
    const { width, height } = SIGNATURE_SIZE;
    const { pixels } = signaturePixels();

    const signature = readSignature({ pixels, width, height, colorSpace: 'srgb' });

    expect(signature.patches).toEqual(PATCHES.map(([r, g, b]) => engineColour(r, g, b, 'srgb')));
  });

  it('reads a rendering at another size by proportion', () => {
    const { width, height } = SIGNATURE_SIZE;
    const { pixels } = signaturePixels();
    const halfWidth = width / 2;
    const halfHeight = height / 2;
    const half = new Uint8ClampedArray(halfWidth * halfHeight * 4);
    for (let y = 0; y < halfHeight; y++) {
      for (let x = 0; x < halfWidth; x++) {
        half.set(
          pixels.subarray((y * 2 * width + x * 2) * 4, (y * 2 * width + x * 2) * 4 + 4),
          (y * halfWidth + x) * 4,
        );
      }
    }

    expect(readSignature({ pixels: half, width: halfWidth, height: halfHeight }).patches).toEqual(
      PATCHES.map(([r, g, b]) => engineColour(r, g, b)),
    );
  });
});
