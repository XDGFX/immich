// Immich fork: what the scopes draw, from a preview's RGBA8 pixels. Pure, so it is tested alone.
import type { EngineColorSpace } from '#lib/engine/engine.ts';

export type ScopeKind = 'histogram' | 'waveform' | 'parade' | 'vectorscope';

/** RGBA8 pixels; an engine render's carry its colour space (absent: Display P3). */
export type Pixels = { pixels: Uint8ClampedArray; width: number; height: number; colorSpace?: EngineColorSpace };

/** Every pixel is read below this count; above it, pixels are sampled evenly. */
export const SCOPE_SAMPLES = 250_000;

export type Clipping = { shadows: number; highlights: number };

/** The share of pixels with any channel at 0 (shadows) or at 255 (highlights). */
export const clipping = ({ pixels }: Pixels): Clipping => {
  let shadows = 0;
  let highlights = 0;
  const count = pixels.length / 4;
  for (let index = 0; index < pixels.length; index += 4) {
    const r = pixels[index];
    const g = pixels[index + 1];
    const b = pixels[index + 2];
    if (r === 0 || g === 0 || b === 0) {
      shadows++;
    }
    if (r === 255 || g === 255 || b === 255) {
      highlights++;
    }
  }
  return count === 0 ? { shadows: 0, highlights: 0 } : { shadows: shadows / count, highlights: highlights / count };
};

/** 256 bins per channel, R, G and B. */
export const histogram = ({ pixels }: Pixels) => {
  const bins = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
  const step = Math.max(1, Math.floor(pixels.length / 4 / SCOPE_SAMPLES)) * 4;
  for (let index = 0; index < pixels.length; index += step) {
    bins[0][pixels[index]]++;
    bins[1][pixels[index + 1]]++;
    bins[2][pixels[index + 2]]++;
  }
  return bins;
};

/** A percentage for a readout: "0.4%", "<0.1%" for a trace, "0%" for none. */
export const formatShare = (share: number) => {
  if (share === 0) {
    return '0%';
  }
  if (share < 0.001) {
    return '<0.1%';
  }
  return `${(share * 100).toFixed(1)}%`;
};
