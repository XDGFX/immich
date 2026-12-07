// Immich fork: a film's signature for the Film panel, six colour patches and a grey ramp as that
// film renders them. The engine develops a small source image laid out here, and the panel reads
// the patches and the ramp back out of the result.
import { engineColour } from '#lib/darkroom/display-pixels.ts';
import type { Pixels } from '#lib/darkroom/scopes.ts';

/** Skin, sky, foliage, red, yellow and blue, as sRGB. */
export const PATCHES: [number, number, number][] = [
  [194, 150, 130],
  [98, 122, 157],
  [87, 108, 67],
  [175, 54, 60],
  [231, 199, 31],
  [56, 61, 150],
];
export const RAMP_STEPS = 12;
const CELL = 32;
/** Six patches across the top half, a black-to-white ramp across the bottom half. */
export const SIGNATURE_SIZE = { width: CELL * PATCHES.length, height: CELL * 2 };

export type Signature = { patches: string[]; ramp: string[] };

/** The source image's RGBA8 pixels. */
export const signaturePixels = () => {
  const { width, height } = SIGNATURE_SIZE;
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4;
      if (y < CELL) {
        pixels.set(PATCHES[Math.floor(x / CELL)], at);
      } else {
        const level = Math.round((Math.floor((x / width) * RAMP_STEPS) / (RAMP_STEPS - 1)) * 255);
        pixels.set([level, level, level], at);
      }
      pixels[at + 3] = 255;
    }
  }
  return { pixels, ...SIGNATURE_SIZE };
};

/** A pixel of the engine's rendering, in the colour space it names, as a CSS colour. */
const colourAt = ({ pixels, width, height, colorSpace }: Pixels, fx: number, fy: number) => {
  const at = (Math.floor(fy * height) * width + Math.floor(fx * width)) * 4;
  return engineColour(pixels[at], pixels[at + 1], pixels[at + 2], colorSpace);
};

/** Reads the patches and ramp from a rendering of the source, at any size. */
export const readSignature = (frame: Pixels): Signature => ({
  patches: PATCHES.map((_, index) => colourAt(frame, (index + 0.5) / PATCHES.length, 0.25)),
  ramp: Array.from({ length: RAMP_STEPS }, (_, index) => colourAt(frame, (index + 0.5) / RAMP_STEPS, 0.75)),
});

/** The source as a PNG file the engine can open. */
export const signatureFile = async () => {
  const { pixels, width, height } = signaturePixels();
  const canvas = new OffscreenCanvas(width, height);
  canvas.getContext('2d')!.putImageData(new ImageData(pixels, width, height), 0, 0);
  return new File([await canvas.convertToBlob({ type: 'image/png' })], 'film-signature.png', { type: 'image/png' });
};
