// The engine's pixels (EngineRender.pixels) are 8-bit, in the colour space the render names: Display
// P3 where page canvases have it, sRGB where they have not (Firefox; the engine encodes it). Drawn
// as they are on a canvas of that space. Display P3 pixels on a browser with only sRGB canvases (a
// bundle that predates the field) are converted, never read as sRGB: decoded, taken through CSS
// Color 4's exact P3-to-sRGB matrix, clipped, encoded.
import type { EngineColorSpace } from '#lib/engine/engine.ts';

const P3_TO_XYZ = [
  [608_311 / 1_250_200, 189_793 / 714_400, 198_249 / 1_000_160],
  [35_783 / 156_275, 247_089 / 357_200, 198_249 / 2_500_400],
  [0, 32_229 / 714_400, 5_220_557 / 5_000_800],
];
const XYZ_TO_SRGB = [
  [12_831 / 3959, -329 / 214, -1974 / 3959],
  [-851_781 / 878_810, 1_648_619 / 878_810, 36_519 / 878_810],
  [705 / 12_673, -2585 / 12_673, 705 / 667],
];
export const P3_TO_SRGB = XYZ_TO_SRGB.map((row) =>
  [0, 1, 2].map((column) => row.reduce((sum, value, k) => sum + value * P3_TO_XYZ[k][column], 0)),
);

const decode = (value: number) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
const encode = (value: number) => (value <= 0.0031308 ? 12.92 * value : 1.055 * value ** (1 / 2.4) - 0.055);
let decoded: Float64Array | undefined;

/** 8-bit Display P3 RGBA as 8-bit sRGB RGBA, alpha kept. */
export const p3ToSrgb = (pixels: Uint8ClampedArray | Uint8Array): Uint8ClampedArray<ArrayBuffer> => {
  decoded ??= Float64Array.from({ length: 256 }, (_, value) => decode(value / 255));
  const out = new Uint8ClampedArray(pixels.length);
  const [[a, b, c], [d, e, f], [g, h, k]] = P3_TO_SRGB;
  const clip = (value: number) => Math.round(255 * encode(Math.min(1, Math.max(0, value))));
  for (let index = 0; index < pixels.length; index += 4) {
    const red = decoded[pixels[index]];
    const green = decoded[pixels[index + 1]];
    const blue = decoded[pixels[index + 2]];
    out[index] = clip(a * red + b * green + c * blue);
    out[index + 1] = clip(d * red + e * green + f * blue);
    out[index + 2] = clip(g * red + h * green + k * blue);
    out[index + 3] = pixels[index + 3];
  }
  return out;
};

let p3Canvas: boolean | undefined;
/** Whether this browser has Display P3 canvases and image data (not Firefox). */
export const hasP3Canvas = (): boolean => {
  if (p3Canvas === undefined) {
    try {
      const context = document.createElement('canvas').getContext('2d', { colorSpace: 'display-p3' });
      p3Canvas =
        context?.getContextAttributes?.().colorSpace === 'display-p3' &&
        // eslint-disable-next-line tscompat/tscompat -- the feature check itself: Firefox has no colorSpace.
        new ImageData(1, 1, { colorSpace: 'display-p3' }).colorSpace === 'display-p3';
    } catch {
      p3Canvas = false;
    }
  }
  return p3Canvas;
};

/** Draws engine pixels into `canvas`, sized to them. */
export const paintEnginePixels = (
  canvas: HTMLCanvasElement,
  {
    pixels,
    width,
    height,
    colorSpace = 'display-p3',
  }: { pixels: Uint8ClampedArray | Uint8Array; width: number; height: number; colorSpace?: EngineColorSpace },
) => {
  canvas.width = width;
  canvas.height = height;
  if (colorSpace === 'srgb') {
    canvas.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(pixels), width, height), 0, 0);
  } else if (hasP3Canvas()) {
    canvas
      .getContext('2d', { colorSpace: 'display-p3' })
      ?.putImageData(new ImageData(new Uint8ClampedArray(pixels), width, height, { colorSpace: 'display-p3' }), 0, 0);
  } else {
    canvas.getContext('2d')?.putImageData(new ImageData(p3ToSrgb(pixels), width, height), 0, 0);
  }
};

/** One engine pixel as a CSS colour in its own space: the browser converts it. */
export const engineColour = (red: number, green: number, blue: number, colorSpace: EngineColorSpace = 'display-p3') =>
  `color(${colorSpace} ${(red / 255).toFixed(4)} ${(green / 255).toFixed(4)} ${(blue / 255).toFixed(4)})`;
