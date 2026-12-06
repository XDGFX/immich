// The develop controls beyond the basic ones: the tone curve, HSL, the black-and-white mix, split
// toning, calibration, presence, detail, the post-crop vignette and the Effects panel's halation.
// Each takes Lightroom's parameter, range and default (ADR 0003, engine/request/README.md "Version
// 3"), except halation, which takes the engine's own. They sit in the part of the panel that shows
// them, so a panel's switch turns all of its controls off together.

import { choice, enabled, number, points, type NumberField } from './field.js';

/** Lightroom's eight HSL bands, in its order. */
export const HSL_BANDS = ['red', 'orange', 'yellow', 'green', 'aqua', 'blue', 'purple', 'magenta'] as const;
export type HslBand = (typeof HSL_BANDS)[number];

/** Each band's centre, degrees of hue (engine/request/README.md, `hsl`). */
export const HSL_BAND_HUES: Record<HslBand, number> = {
  red: 0,
  orange: 30,
  yellow: 60,
  green: 120,
  aqua: 180,
  blue: 240,
  purple: 270,
  magenta: 300,
};

export const CURVE_CHANNELS = ['rgb', 'red', 'green', 'blue'] as const;
export type CurveChannel = (typeof CURVE_CHANNELS)[number];

export const VIGNETTE_STYLES = ['highlight-priority', 'colour-priority', 'paint-overlay'] as const;
export type VignetteStyle = (typeof VIGNETTE_STYLES)[number];

const pascal = <S extends string>(key: S) => (key[0].toUpperCase() + key.slice(1)) as Capitalize<S>;

/** A field name for one band: `hue` and `red` give `hueRed`. */
export const bandKey = <P extends string, B extends HslBand>(prefix: P, band: B) =>
  `${prefix}${pascal(band)}` as `${P}${Capitalize<B>}`;

const perBand = <P extends string>(prefix: P) =>
  Object.fromEntries(HSL_BANDS.map((band) => [bandKey(prefix, band), number(0, -100, 100)])) as {
    [B in HslBand as `${P}${Capitalize<B>}`]: NumberField;
  };

/** Added to the light part: presence, then the tone curve. */
export const LIGHT_DEVELOP_FIELDS = {
  texture: number(0, -100, 100),
  clarity: number(0, -100, 100),
  dehaze: number(0, -100, 100),
  /** The parametric curve's four regions, and where they meet, % of the tone scale. */
  curveShadows: number(0, -100, 100),
  curveDarks: number(0, -100, 100),
  curveLights: number(0, -100, 100),
  curveHighlights: number(0, -100, 100),
  curveShadowSplit: number(25, 0, 100),
  curveMidtoneSplit: number(50, 0, 100),
  curveHighlightSplit: number(75, 0, 100),
  /** The point curves: the composite, then each channel's. */
  curveRgb: points(),
  curveRed: points(),
  curveGreen: points(),
  curveBlue: points(),
};

/** Added to the colour part: HSL, the treatment and its mix, split toning, calibration. */
export const COLOUR_DEVELOP_FIELDS = {
  ...perBand('hue'),
  ...perBand('saturation'),
  ...perBand('luminance'),
  /** Lightroom's Treatment: true renders black and white, with the mix in HSL's place. */
  blackAndWhite: enabled(false),
  ...perBand('mix'),
  splitShadowHue: number(0, 0, 360),
  splitShadowSaturation: number(0, 0, 100),
  splitHighlightHue: number(0, 0, 360),
  splitHighlightSaturation: number(0, 0, 100),
  splitBalance: number(0, -100, 100),
  calibrationShadowTint: number(0, -100, 100),
  calibrationRedHue: number(0, -100, 100),
  calibrationRedSaturation: number(0, -100, 100),
  calibrationGreenHue: number(0, -100, 100),
  calibrationGreenSaturation: number(0, -100, 100),
  calibrationBlueHue: number(0, -100, 100),
  calibrationBlueSaturation: number(0, -100, 100),
};

/**
 * The detail part: sharpening and noise reduction. The defaults are the engine's, where nothing is
 * applied; Lightroom's own defaults for a raw (LIGHTROOM_RAW_DETAIL) are what an import writes.
 */
export const DETAIL_PART = {
  enabled: enabled(),
  sharpenAmount: number(0, 0, 150),
  /** Pixels of the original. */
  sharpenRadius: number(1, 0.5, 3, 0.1),
  sharpenDetail: number(25, 0, 100),
  sharpenMasking: number(0, 0, 100),
  noiseLuminance: number(0, 0, 100),
  noiseLuminanceDetail: number(50, 0, 100),
  noiseLuminanceContrast: number(0, 0, 100),
  noiseColour: number(0, 0, 100),
  noiseColourDetail: number(50, 0, 100),
  noiseColourSmoothness: number(50, 0, 100),
};

/** What Lightroom applies to a camera raw whose sidecar is silent about detail. */
export const LIGHTROOM_RAW_DETAIL = { sharpenAmount: 40, noiseColour: 25 } as const;

/** The effects part: the post-crop vignette and our halation. */
export const EFFECTS_PART = {
  enabled: enabled(),
  vignetteAmount: number(0, -100, 100),
  vignetteMidpoint: number(50, 0, 100),
  vignetteRoundness: number(0, -100, 100),
  vignetteFeather: number(50, 0, 100),
  vignetteHighlights: number(0, 0, 100),
  vignetteStyle: choice(VIGNETTE_STYLES, 'highlight-priority'),
  /**
   * Whether the three halation values below are set. Once they are, they stand in for a film's own
   * halation rather than adding to it, so the sliders can start from the film's values.
   */
  ownHalation: enabled(false),
  /** The engine's Halation Return, % of a bright area's red light. */
  halationAmount: number(0, 0, 100, 0.1),
  /** The halo's spread, micrometres of a 35 mm frame. */
  halationRadius: number(150, 0, 1000),
  /** 0 is a colour film's red halo, 1 keeps the light's own colour. */
  halationColour: number(0, 0, 1, 0.01),
};
