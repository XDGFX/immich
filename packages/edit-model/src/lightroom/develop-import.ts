// Lightroom's remaining develop settings as ours: presence, the tone curve, HSL, the
// black-and-white mix, split toning, calibration, the post-crop vignette, sharpening and noise
// reduction. Each `crs:` number goes onto the field of the same meaning unchanged (ADR 0003); none
// is drawn by Adobe's algorithm, so a setting that does anything is approximated
// (engine/request/README.md, "Lightroom's sliders").

import {
  bandKey,
  CURVE_CHANNELS,
  HSL_BANDS,
  LIGHTROOM_RAW_DETAIL,
  VIGNETTE_STYLES,
  type CurveChannel,
} from '../develop-fields.js';
import { orderedSplits } from '../develop-request.js';
import { PART_SCHEMAS, type Field, type Parts } from '../edit.js';
import { isCurve, sameValue, type NumberField, type Point } from '../field.js';
import type { CrsSettings } from './crs.js';
import type { FlagKind, ImportFlag, ImportReason } from './import.js';

/** The controls an imported setting can belong to, for wording how ours differs from Lightroom's. */
export type DevelopControl =
  | 'texture'
  | 'clarity'
  | 'dehaze'
  | 'parametric-curve'
  | 'point-curve'
  | 'hsl'
  | 'black-and-white-mix'
  | 'split-toning'
  | 'colour-grading'
  | 'calibration'
  | 'vignette'
  | 'sharpening'
  | 'noise-reduction';

type DevelopPart = 'light' | 'colour' | 'detail' | 'effects';

export type DevelopSlider = {
  key: string;
  control: DevelopControl;
  set: (parts: Parts, value: number) => void;
  min: number;
  max: number;
  /** The value at which the field does nothing: ours, which is not always Lightroom's default. */
  rest: number;
  /** Why the setting does nothing in this edit although it has moved, if so. */
  unused?: (parts: Parts, state: { monochrome: boolean }) => ImportReason | null;
};

const pascal = (key: string) => key[0].toUpperCase() + key.slice(1);

const slider = <P extends DevelopPart>(
  key: string,
  control: DevelopControl,
  part: P,
  field: keyof Parts[P] & string,
  unused?: DevelopSlider['unused'],
): DevelopSlider => {
  const schema = (PART_SCHEMAS[part] as Record<string, Field>)[field] as NumberField;
  return {
    key,
    control,
    min: schema.min,
    max: schema.max,
    rest: schema.default,
    unused,
    set: (parts, value) => ((parts[part] as Record<string, unknown>)[field] = value),
  };
};

/** Does nothing until the setting named has moved from 0. */
const needs =
  (setting: string, moved: (parts: Parts) => boolean): DevelopSlider['unused'] =>
  (parts) =>
    moved(parts) ? null : { code: 'unused', needs: setting };

const curveMoved = ({ light }: Parts) =>
  light.curveShadows !== 0 || light.curveDarks !== 0 || light.curveLights !== 0 || light.curveHighlights !== 0;
const inColour: DevelopSlider['unused'] = (_, { monochrome }) =>
  monochrome ? { code: 'ignored-in-black-and-white' } : null;
const inBlackAndWhite: DevelopSlider['unused'] = (_, { monochrome }) =>
  monochrome ? null : { code: 'unused-in-colour' };
const sharpened = needs('Sharpness', ({ detail }) => detail.sharpenAmount > 0);
const luminanceSmoothed = needs('LuminanceSmoothing', ({ detail }) => detail.noiseLuminance > 0);
const colourSmoothed = needs('ColorNoiseReduction', ({ detail }) => detail.noiseColour > 0);
const vignetted = needs('PostCropVignetteAmount', ({ effects }) => effects.vignetteAmount !== 0);

/**
 * Every plain slider, a master before the settings that only shape it, so `unused` can tell
 * whether the master is on by the time it is asked.
 */
export const DEVELOP_SLIDERS: DevelopSlider[] = [
  slider('Texture', 'texture', 'light', 'texture'),
  slider('Clarity2012', 'clarity', 'light', 'clarity'),
  slider('Dehaze', 'dehaze', 'light', 'dehaze'),

  slider('ParametricShadows', 'parametric-curve', 'light', 'curveShadows'),
  slider('ParametricDarks', 'parametric-curve', 'light', 'curveDarks'),
  slider('ParametricLights', 'parametric-curve', 'light', 'curveLights'),
  slider('ParametricHighlights', 'parametric-curve', 'light', 'curveHighlights'),
  ...(['Shadow', 'Midtone', 'Highlight'] as const).map((split) =>
    slider(
      `Parametric${split}Split`,
      'parametric-curve',
      'light',
      `curve${split}Split`,
      needs('ParametricShadows', curveMoved),
    ),
  ),

  ...(['hue', 'saturation', 'luminance'] as const).flatMap((axis) =>
    HSL_BANDS.map((band) =>
      slider(`${pascal(axis)}Adjustment${pascal(band)}`, 'hsl', 'colour', bandKey(axis, band), inColour),
    ),
  ),
  ...HSL_BANDS.map((band) =>
    slider(`GrayMixer${pascal(band)}`, 'black-and-white-mix', 'colour', bandKey('mix', band), inBlackAndWhite),
  ),

  slider('SplitToningShadowSaturation', 'split-toning', 'colour', 'splitShadowSaturation'),
  slider('SplitToningHighlightSaturation', 'split-toning', 'colour', 'splitHighlightSaturation'),
  slider(
    'SplitToningShadowHue',
    'split-toning',
    'colour',
    'splitShadowHue',
    needs('SplitToningShadowSaturation', ({ colour }) => colour.splitShadowSaturation > 0),
  ),
  slider(
    'SplitToningHighlightHue',
    'split-toning',
    'colour',
    'splitHighlightHue',
    needs('SplitToningHighlightSaturation', ({ colour }) => colour.splitHighlightSaturation > 0),
  ),
  slider(
    'SplitToningBalance',
    'split-toning',
    'colour',
    'splitBalance',
    needs(
      'SplitToningShadowSaturation',
      ({ colour }) => colour.splitShadowSaturation > 0 || colour.splitHighlightSaturation > 0,
    ),
  ),

  slider('ShadowTint', 'calibration', 'colour', 'calibrationShadowTint'),
  ...(['Red', 'Green', 'Blue'] as const).flatMap((primary) => [
    slider(`${primary}Hue`, 'calibration', 'colour', `calibration${primary}Hue`),
    slider(`${primary}Saturation`, 'calibration', 'colour', `calibration${primary}Saturation`),
  ]),

  slider('PostCropVignetteAmount', 'vignette', 'effects', 'vignetteAmount'),
  slider('PostCropVignetteMidpoint', 'vignette', 'effects', 'vignetteMidpoint', vignetted),
  slider('PostCropVignetteRoundness', 'vignette', 'effects', 'vignetteRoundness', vignetted),
  slider('PostCropVignetteFeather', 'vignette', 'effects', 'vignetteFeather', vignetted),
  slider('PostCropVignetteHighlightContrast', 'vignette', 'effects', 'vignetteHighlights', vignetted),

  slider('Sharpness', 'sharpening', 'detail', 'sharpenAmount'),
  slider('SharpenRadius', 'sharpening', 'detail', 'sharpenRadius', sharpened),
  slider('SharpenDetail', 'sharpening', 'detail', 'sharpenDetail', sharpened),
  slider('SharpenEdgeMasking', 'sharpening', 'detail', 'sharpenMasking', sharpened),

  slider('LuminanceSmoothing', 'noise-reduction', 'detail', 'noiseLuminance'),
  slider('LuminanceNoiseReductionDetail', 'noise-reduction', 'detail', 'noiseLuminanceDetail', luminanceSmoothed),
  slider('LuminanceNoiseReductionContrast', 'noise-reduction', 'detail', 'noiseLuminanceContrast', luminanceSmoothed),
  slider('ColorNoiseReduction', 'noise-reduction', 'detail', 'noiseColour'),
  slider('ColorNoiseReductionDetail', 'noise-reduction', 'detail', 'noiseColourDetail', colourSmoothed),
  slider('ColorNoiseReductionSmoothness', 'noise-reduction', 'detail', 'noiseColourSmoothness', colourSmoothed),
];

/**
 * What Lightroom applies where the sidecar is silent: sharpening and colour noise reduction on a
 * camera raw. Written before the sidecar's own settings, which replace them.
 */
export const applyLightroomDefaults = (parts: Parts, settings: CrsSettings, { raw }: { raw: boolean }) => {
  if (!raw) {
    return;
  }
  if (settings.values.Sharpness === undefined) {
    parts.detail.sharpenAmount = LIGHTROOM_RAW_DETAIL.sharpenAmount;
  }
  if (settings.values.ColorNoiseReduction === undefined) {
    parts.detail.noiseColour = LIGHTROOM_RAW_DETAIL.noiseColour;
  }
};

const CURVE_SETTINGS: Record<CurveChannel, string> = {
  rgb: 'ToneCurvePV2012',
  red: 'ToneCurvePV2012Red',
  green: 'ToneCurvePV2012Green',
  blue: 'ToneCurvePV2012Blue',
};
const CURVE_FIELDS = { rgb: 'curveRgb', red: 'curveRed', green: 'curveGreen', blue: 'curveBlue' } as const;

const number = (text: string) => Number(text.trim().replace(/^\+/, ''));

/** A `crs:` point curve (`x, y` items) as points, or null when it is not a curve the engine takes. */
const pointsOf = (items: string[]): Point[] | null => {
  const curve = items.map((item) => item.split(',').map((part) => number(part)));
  return isCurve(PART_SCHEMAS.light.curveRgb, curve) ? curve : null;
};

type Flag = (setting: string, kind: FlagKind, reason: ImportReason) => void;

/** The point curves: copied as they are, exact at the points and close between them. */
const pointCurves = (settings: CrsSettings, parts: Parts, flag: Flag) => {
  for (const channel of CURVE_CHANNELS) {
    const setting = CURVE_SETTINGS[channel];
    const items = settings.lists[setting];
    if (!items) {
      continue;
    }
    const curve = pointsOf(items);
    if (!curve) {
      flag(setting, 'dropped', { code: 'curve-unreadable', points: items.length });
    } else if (sameValue(PART_SCHEMAS.light.curveRgb, curve, PART_SCHEMAS.light.curveRgb.default)) {
      flag(setting, 'exact', { code: 'default' });
    } else {
      parts.light[CURVE_FIELDS[channel]] = curve;
      flag(setting, 'approximated', { code: 'develop', control: 'point-curve', limitedTo: null });
    }
  }
};

/** The vignette's Style: Lightroom's 1, 2, 3 by name. */
const vignetteStyle = (settings: CrsSettings, parts: Parts, flag: Flag) => {
  const text = settings.values.PostCropVignetteStyle;
  if (text === undefined) {
    return;
  }
  const style = VIGNETTE_STYLES[number(text) - 1];
  if (!style) {
    flag('PostCropVignetteStyle', 'dropped', { code: 'not-a-number', value: text });
    return;
  }
  parts.effects.vignetteStyle = style;
  if (style === PART_SCHEMAS.effects.vignetteStyle.default) {
    flag('PostCropVignetteStyle', 'exact', { code: 'default' });
  } else if (parts.effects.vignetteAmount === 0) {
    flag('PostCropVignetteStyle', 'exact', { code: 'unused', needs: 'PostCropVignetteAmount' });
  } else {
    flag('PostCropVignetteStyle', 'approximated', { code: 'develop', control: 'vignette', limitedTo: null });
  }
};

/** Color Grading's settings that split toning cannot carry, and what each needs to do anything. */
const COLOUR_GRADING: { key: string; rest: number; needs?: string }[] = [
  { key: 'ColorGradeMidtoneSat', rest: 0 },
  { key: 'ColorGradeMidtoneHue', rest: 0, needs: 'ColorGradeMidtoneSat' },
  { key: 'ColorGradeGlobalSat', rest: 0 },
  { key: 'ColorGradeGlobalHue', rest: 0, needs: 'ColorGradeGlobalSat' },
  { key: 'ColorGradeShadowLum', rest: 0 },
  { key: 'ColorGradeMidtoneLum', rest: 0 },
  { key: 'ColorGradeHighlightLum', rest: 0 },
  { key: 'ColorGradeGlobalLum', rest: 0 },
  // How Lightroom blends the shadow and highlight tints; ours cross over their own way.
  { key: 'ColorGradeBlending', rest: 50, needs: 'SplitToningShadowSaturation' },
];

/**
 * Lightroom 10's Color Grading. Its shadows and highlights are the split toning (Lightroom writes
 * them as `SplitToning*` too); its midtones, global tint, luminances and blending have no control
 * here, so each of those that does anything is dropped.
 */
const colourGrading = (settings: CrsSettings, parts: Parts, flag: Flag) => {
  const toned = parts.colour.splitShadowSaturation > 0 || parts.colour.splitHighlightSaturation > 0;
  for (const { key, rest, needs: master } of COLOUR_GRADING) {
    const text = settings.values[key];
    if (text === undefined) {
      continue;
    }
    const value = number(text);
    if (!Number.isFinite(value)) {
      flag(key, 'dropped', { code: 'not-a-number', value: text });
    } else if (value === rest) {
      flag(key, 'exact', { code: 'default' });
    } else if (
      master !== undefined &&
      (master === 'SplitToningShadowSaturation' ? !toned : number(settings.values[master] ?? '0') === 0)
    ) {
      flag(key, 'exact', { code: 'unused', needs: master });
    } else {
      flag(key, 'dropped', { code: 'develop', control: 'colour-grading', limitedTo: null });
    }
  }
};

/** Everything here that is not a plain slider. Runs after the sliders, which it reads. */
export const importDevelop = (settings: CrsSettings, parts: Parts, flag: Flag) => {
  pointCurves(settings, parts, flag);
  vignetteStyle(settings, parts, flag);
  colourGrading(settings, parts, flag);
  const { shadowSplit, midtoneSplit, highlightSplit } = orderedSplits(parts.light);
  Object.assign(parts.light, {
    curveShadowSplit: shadowSplit,
    curveMidtoneSplit: midtoneSplit,
    curveHighlightSplit: highlightSplit,
  });
};
