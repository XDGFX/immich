// The version-3 groups of the engine request (engine/request/README.md, "Version 3: the remaining
// develop controls"), from the parts that hold them. Lightroom's numbers go across as they are.
// Each group's switch is its panel's: a panel that holds several groups switches them together.

import { bandKey, HSL_BANDS, type HslBand, type VignetteStyle } from './develop-fields.js';
import { PART_SCHEMAS, type Parts } from './edit.js';
import type { Point } from './field.js';

type Bands = Record<HslBand, number>;

export type DevelopRequest = {
  curve: {
    enabled: boolean;
    parametric: {
      shadows: number;
      darks: number;
      lights: number;
      highlights: number;
      shadowSplit: number;
      midtoneSplit: number;
      highlightSplit: number;
    };
    point: { rgb: Point[]; red: Point[]; green: Point[]; blue: Point[] };
  };
  hsl: { enabled: boolean; hue: Bands; saturation: Bands; luminance: Bands };
  blackAndWhite: { enabled: boolean } & Bands;
  splitToning: {
    enabled: boolean;
    shadowHue: number;
    shadowSaturation: number;
    highlightHue: number;
    highlightSaturation: number;
    balance: number;
  };
  calibration: {
    enabled: boolean;
    shadowTint: number;
    redHue: number;
    redSaturation: number;
    greenHue: number;
    greenSaturation: number;
    blueHue: number;
    blueSaturation: number;
  };
  vignette: {
    enabled: boolean;
    amount: number;
    midpoint: number;
    roundness: number;
    feather: number;
    highlights: number;
    style: VignetteStyle;
  };
  sharpening: { enabled: boolean; amount: number; radius: number; detail: number; masking: number };
  noiseReduction: {
    enabled: boolean;
    luminance: number;
    luminanceDetail: number;
    luminanceContrast: number;
    colour: number;
    colourDetail: number;
    colourSmoothness: number;
  };
  effects: { enabled: boolean; halation: { amount: number; radius: number; colour: number } };
};

/** `film.halation` that turns a film's own halation off (the contract's −6 stops). */
export const FILM_HALATION_OFF = PART_SCHEMAS.film.halation.min;

type Splits = Pick<Parts['light'], 'curveShadowSplit' | 'curveMidtoneSplit' | 'curveHighlightSplit'>;
export type SplitKey = keyof Splits;

/** The least the parametric curve's splits may sit apart: the engine refuses splits that meet. */
export const SPLIT_GAP = 1;

/** How far one split may move while the other two stay where they are. */
export const splitRange = (light: Splits, key: SplitKey): { min: number; max: number } => {
  const { min, max } = PART_SCHEMAS.light[key];
  switch (key) {
    case 'curveShadowSplit': {
      return { min, max: light.curveMidtoneSplit - SPLIT_GAP };
    }
    case 'curveMidtoneSplit': {
      return { min: light.curveShadowSplit + SPLIT_GAP, max: light.curveHighlightSplit - SPLIT_GAP };
    }
    case 'curveHighlightSplit': {
      return { min: light.curveMidtoneSplit + SPLIT_GAP, max };
    }
  }
};

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/**
 * The splits as the engine takes them, strictly increasing. The editor and the importer keep them
 * so; this holds for an edit that came from anywhere else, which would otherwise not render at all.
 */
export const orderedSplits = (light: Splits) => {
  const { min, max } = PART_SCHEMAS.light.curveShadowSplit;
  const shadowSplit = clamp(light.curveShadowSplit, min, max - 2 * SPLIT_GAP);
  const midtoneSplit = clamp(light.curveMidtoneSplit, shadowSplit + SPLIT_GAP, max - SPLIT_GAP);
  const highlightSplit = clamp(light.curveHighlightSplit, midtoneSplit + SPLIT_GAP, max);
  return { shadowSplit, midtoneSplit, highlightSplit };
};

const bands = (part: Record<string, unknown>, prefix: string) =>
  Object.fromEntries(HSL_BANDS.map((band) => [band, part[bandKey(prefix, band)]])) as Bands;

/** Whether the Effects panel's halation stands in for the film's own. */
export const halationStandsIn = ({ effects }: Pick<Parts, 'effects'>) => effects.enabled && effects.ownHalation;

export const developRequest = ({
  light,
  colour,
  detail,
  effects,
}: Pick<Parts, 'light' | 'colour' | 'detail' | 'effects'>): DevelopRequest => ({
  curve: {
    enabled: light.enabled,
    parametric: {
      shadows: light.curveShadows,
      darks: light.curveDarks,
      lights: light.curveLights,
      highlights: light.curveHighlights,
      ...orderedSplits(light),
    },
    point: { rgb: light.curveRgb, red: light.curveRed, green: light.curveGreen, blue: light.curveBlue },
  },
  hsl: {
    enabled: colour.enabled,
    hue: bands(colour, 'hue'),
    saturation: bands(colour, 'saturation'),
    luminance: bands(colour, 'luminance'),
  },
  // The treatment follows the panel's switch too, or the photograph would stay grey with Colour off.
  blackAndWhite: { enabled: colour.enabled && colour.blackAndWhite, ...bands(colour, 'mix') },
  splitToning: {
    enabled: colour.enabled,
    shadowHue: colour.splitShadowHue,
    shadowSaturation: colour.splitShadowSaturation,
    highlightHue: colour.splitHighlightHue,
    highlightSaturation: colour.splitHighlightSaturation,
    balance: colour.splitBalance,
  },
  calibration: {
    enabled: colour.enabled,
    shadowTint: colour.calibrationShadowTint,
    redHue: colour.calibrationRedHue,
    redSaturation: colour.calibrationRedSaturation,
    greenHue: colour.calibrationGreenHue,
    greenSaturation: colour.calibrationGreenSaturation,
    blueHue: colour.calibrationBlueHue,
    blueSaturation: colour.calibrationBlueSaturation,
  },
  vignette: {
    enabled: effects.enabled,
    amount: effects.vignetteAmount,
    midpoint: effects.vignetteMidpoint,
    roundness: effects.vignetteRoundness,
    feather: effects.vignetteFeather,
    highlights: effects.vignetteHighlights,
    style: effects.vignetteStyle,
  },
  sharpening: {
    enabled: detail.enabled,
    amount: detail.sharpenAmount,
    radius: detail.sharpenRadius,
    detail: detail.sharpenDetail,
    masking: detail.sharpenMasking,
  },
  noiseReduction: {
    enabled: detail.enabled,
    luminance: detail.noiseLuminance,
    luminanceDetail: detail.noiseLuminanceDetail,
    luminanceContrast: detail.noiseLuminanceContrast,
    colour: detail.noiseColour,
    colourDetail: detail.noiseColourDetail,
    colourSmoothness: detail.noiseColourSmoothness,
  },
  effects: {
    enabled: effects.enabled,
    halation: effects.ownHalation
      ? { amount: effects.halationAmount, radius: effects.halationRadius, colour: effects.halationColour }
      : {
          amount: PART_SCHEMAS.effects.halationAmount.default,
          radius: PART_SCHEMAS.effects.halationRadius.default,
          colour: PART_SCHEMAS.effects.halationColour.default,
        },
  },
});
