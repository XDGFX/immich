import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LIGHTROOM_RAW_DETAIL } from '../develop-fields.js';
import { defaultPart, PART_SCHEMAS } from '../edit.js';
import { parseCrs, type CrsSettings } from './crs.js';
import { importLightroom, type ImportFlag } from './import.js';

// crs: blocks laid out as Lightroom writes them, with invented values (fixtures/README.md).
const fixture = (name: string) =>
  parseCrs(readFileSync(new URL(`../fixtures/lightroom/${name}.xmp`, import.meta.url), 'utf8')) as CrsSettings;

const raw = { raw: true, asShotWhite: null };
const settingsOf = (values: Record<string, string>): CrsSettings => ({ values, lists: {}, structs: {} });

/** Each setting's kind and reason, for the settings whose names match. */
const flagsFor = (flags: ImportFlag[], test: RegExp) =>
  Object.fromEntries(
    flags.filter(({ setting }) => test.test(setting)).map(({ setting, kind, reason }) => [setting, [kind, reason]]),
  );

const moved = (control: string) => ['approximated', { code: 'develop', control, limitedTo: null }];
const atRest = ['exact', { code: 'default' }];
const unused = (needs: string) => ['exact', { code: 'unused', needs }];

describe('curves, HSL and calibration from a Lightroom edit', () => {
  const { parts, flags } = importLightroom(fixture('curves-hsl-calibration'), raw);

  it('copies each point curve as it is, a falling one included, and flags it approximated', () => {
    expect(parts.light.curveRgb).toEqual([
      [0, 55],
      [40, 62],
      [96, 104],
      [160, 172],
      [214, 228],
      [255, 250],
    ]);
    // The red curve ends lower than the point before it: Lightroom allows that, and so does the engine.
    expect(parts.light.curveRed).toEqual([
      [0, 12],
      [64, 58],
      [128, 132],
      [192, 186],
      [230, 240],
      [255, 236],
    ]);
    expect(flagsFor(flags, /^ToneCurvePV2012(Red)?$/)).toEqual({
      ToneCurvePV2012: moved('point-curve'),
      ToneCurvePV2012Red: moved('point-curve'),
    });
  });

  it('counts a straight curve as exact, and drops one whose points do not move rightwards', () => {
    expect(parts.light.curveGreen).toEqual(PART_SCHEMAS.light.curveGreen.default);
    expect(parts.light.curveBlue).toEqual(PART_SCHEMAS.light.curveBlue.default);
    expect(flagsFor(flags, /^ToneCurvePV2012(Green|Blue)$/)).toEqual({
      ToneCurvePV2012Green: atRest,
      ToneCurvePV2012Blue: ['dropped', { code: 'curve-unreadable', points: 4 }],
    });
  });

  it('copies the parametric curve with its splits', () => {
    expect(parts.light).toMatchObject({
      curveShadows: -12,
      curveDarks: 8,
      curveLights: 0,
      curveHighlights: 15,
      curveShadowSplit: 14,
      curveMidtoneSplit: 60,
      curveHighlightSplit: 75,
    });
    expect(flagsFor(flags, /^Parametric/)).toEqual({
      ParametricShadows: moved('parametric-curve'),
      ParametricDarks: moved('parametric-curve'),
      ParametricLights: atRest,
      ParametricHighlights: moved('parametric-curve'),
      ParametricShadowSplit: moved('parametric-curve'),
      ParametricMidtoneSplit: moved('parametric-curve'),
      ParametricHighlightSplit: atRest,
    });
  });

  it("copies HSL band by band onto Lightroom's eight bands", () => {
    expect(parts.colour).toMatchObject({
      hueRed: 6,
      hueOrange: -9,
      hueYellow: 0,
      hueGreen: 22,
      hueAqua: 0,
      hueBlue: -4,
      huePurple: 0,
      hueMagenta: 0,
      saturationRed: -15,
      saturationOrange: 12,
      saturationYellow: 0,
      saturationGreen: -30,
      saturationAqua: 0,
      saturationBlue: 18,
      saturationPurple: 0,
      saturationMagenta: -100,
      luminanceRed: 0,
      luminanceOrange: 25,
      luminanceYellow: 0,
      luminanceGreen: 0,
      luminanceAqua: -7,
      luminanceBlue: -40,
      luminancePurple: 0,
      luminanceMagenta: 0,
    });
    const hsl = flagsFor(flags, /^(Hue|Saturation|Luminance)Adjustment/);
    expect(Object.keys(hsl)).toHaveLength(24);
    for (const setting of ['HueAdjustmentRed', 'SaturationAdjustmentMagenta', 'LuminanceAdjustmentBlue']) {
      expect(hsl[setting], setting).toEqual(moved('hsl'));
    }
    for (const setting of ['HueAdjustmentYellow', 'SaturationAdjustmentAqua', 'LuminanceAdjustmentRed']) {
      expect(hsl[setting], setting).toEqual(atRest);
    }
  });

  it("keeps the black-and-white mix of a photo in colour, where it does nothing, as Lightroom's does", () => {
    expect(parts.colour).toMatchObject({ blackAndWhite: false, mixRed: -40, mixYellow: 10, mixBlue: 0 });
    expect(flagsFor(flags, /^(GrayMixer|ConvertToGrayscale)/)).toEqual({
      GrayMixerRed: ['exact', { code: 'unused-in-colour' }],
      GrayMixerYellow: ['exact', { code: 'unused-in-colour' }],
      ConvertToGrayscale: ['exact', { code: 'colour' }],
    });
  });

  it('copies split toning, and counts a hue with no saturation as doing nothing', () => {
    expect(parts.colour).toMatchObject({
      splitShadowHue: 220,
      splitShadowSaturation: 18,
      splitHighlightHue: 45,
      splitHighlightSaturation: 0,
      splitBalance: -20,
    });
    expect(flagsFor(flags, /^SplitToning/)).toEqual({
      SplitToningShadowHue: moved('split-toning'),
      SplitToningShadowSaturation: moved('split-toning'),
      SplitToningHighlightHue: unused('SplitToningHighlightSaturation'),
      SplitToningHighlightSaturation: atRest,
      SplitToningBalance: moved('split-toning'),
    });
  });

  it('copies calibration: the three primaries and the shadow tint', () => {
    expect(parts.colour).toMatchObject({
      calibrationShadowTint: -2,
      calibrationRedHue: 20,
      calibrationRedSaturation: 0,
      calibrationGreenHue: 35,
      calibrationGreenSaturation: 0,
      calibrationBlueHue: 0,
      calibrationBlueSaturation: 15,
    });
    expect(flagsFor(flags, /^(ShadowTint|(Red|Green|Blue)(Hue|Saturation))$/)).toEqual({
      ShadowTint: moved('calibration'),
      RedHue: moved('calibration'),
      RedSaturation: atRest,
      GreenHue: moved('calibration'),
      GreenSaturation: atRest,
      BlueHue: atRest,
      BlueSaturation: moved('calibration'),
    });
  });

  it("gives a raw whose sidecar is silent about detail Lightroom's own defaults", () => {
    expect(parts.detail).toEqual({
      ...defaultPart('detail'),
      sharpenAmount: LIGHTROOM_RAW_DETAIL.sharpenAmount,
      noiseColour: LIGHTROOM_RAW_DETAIL.noiseColour,
    });
    expect(flagsFor(flags, /^(Sharp|.*Noise)/)).toEqual({});
  });
});

describe('detail, presence, the vignette and colour grading from a Lightroom edit', () => {
  const { parts, flags } = importLightroom(fixture('detail-vignette-grade'), raw);

  it('copies sharpening: amount, radius, detail and masking', () => {
    expect(parts.detail).toMatchObject({
      sharpenAmount: 60,
      sharpenRadius: 1.3,
      sharpenDetail: 35,
      sharpenMasking: 20,
    });
    expect(flagsFor(flags, /^Sharp/)).toEqual({
      Sharpness: moved('sharpening'),
      SharpenRadius: moved('sharpening'),
      SharpenDetail: moved('sharpening'),
      SharpenEdgeMasking: moved('sharpening'),
    });
  });

  it('copies noise reduction, and counts what shapes a smoothing that is off as doing nothing', () => {
    expect(parts.detail).toMatchObject({
      noiseLuminance: 25,
      noiseLuminanceDetail: 60,
      noiseLuminanceContrast: 10,
      noiseColour: 0,
      noiseColourDetail: 45,
      noiseColourSmoothness: 55,
    });
    expect(flagsFor(flags, /Noise|LuminanceSmoothing/)).toEqual({
      LuminanceSmoothing: moved('noise-reduction'),
      LuminanceNoiseReductionDetail: moved('noise-reduction'),
      LuminanceNoiseReductionContrast: moved('noise-reduction'),
      ColorNoiseReduction: atRest,
      ColorNoiseReductionDetail: unused('ColorNoiseReduction'),
      ColorNoiseReductionSmoothness: unused('ColorNoiseReduction'),
    });
  });

  it('copies texture, clarity and dehaze to the same sliders, approximated', () => {
    expect(parts.light).toMatchObject({ texture: 15, clarity: 20, dehaze: -8 });
    expect(flagsFor(flags, /^(Texture|Clarity2012|Dehaze)$/)).toEqual({
      Texture: moved('texture'),
      Clarity2012: moved('clarity'),
      Dehaze: moved('dehaze'),
    });
  });

  it("copies the post-crop vignette, its style by name and Lightroom's Highlights as ours", () => {
    expect(parts.effects).toMatchObject({
      vignetteAmount: -25,
      vignetteMidpoint: 40,
      vignetteRoundness: 10,
      vignetteFeather: 50,
      vignetteHighlights: 30,
      vignetteStyle: 'colour-priority',
    });
    expect(flagsFor(flags, /^PostCropVignette/)).toEqual({
      PostCropVignetteAmount: moved('vignette'),
      PostCropVignetteMidpoint: moved('vignette'),
      PostCropVignetteRoundness: moved('vignette'),
      PostCropVignetteFeather: atRest,
      PostCropVignetteHighlightContrast: moved('vignette'),
      PostCropVignetteStyle: moved('vignette'),
    });
  });

  it('takes colour grading by its shadows and highlights only, and drops the rest that does anything', () => {
    expect(parts.colour).toMatchObject({
      splitShadowHue: 210,
      splitShadowSaturation: 12,
      splitHighlightHue: 40,
      splitHighlightSaturation: 9,
      splitBalance: 5,
    });
    const lost = ['dropped', { code: 'develop', control: 'colour-grading', limitedTo: null }];
    expect(flagsFor(flags, /^ColorGrade/)).toEqual({
      ColorGradeMidtoneHue: lost,
      ColorGradeMidtoneSat: lost,
      ColorGradeShadowLum: atRest,
      ColorGradeMidtoneLum: lost,
      ColorGradeHighlightLum: atRest,
      ColorGradeBlending: lost,
      ColorGradeGlobalHue: unused('ColorGradeGlobalSat'),
      ColorGradeGlobalSat: atRest,
      ColorGradeGlobalLum: atRest,
    });
  });
});

describe("Lightroom's defaults for detail", () => {
  it("leaves a JPEG without sharpening or colour noise reduction, as Lightroom's default for one is none", () => {
    const { parts } = importLightroom(settingsOf({ HasSettings: 'True' }), { raw: false, asShotWhite: null });

    expect(parts.detail).toEqual(defaultPart('detail'));
  });

  it("takes the sidecar's word over the default: a raw with sharpening turned off stays off", () => {
    const { parts, flags } = importLightroom(settingsOf({ Sharpness: '0', ColorNoiseReduction: '40' }), raw);

    expect(parts.detail).toMatchObject({ sharpenAmount: 0, noiseColour: 40 });
    expect(flagsFor(flags, /^(Sharpness|ColorNoiseReduction)$/)).toEqual({
      Sharpness: atRest,
      ColorNoiseReduction: moved('noise-reduction'),
    });
  });

  it("flags Lightroom's own default sharpening as approximated: 40 sharpens, and not as Lightroom does", () => {
    const { flags } = importLightroom(settingsOf({ Sharpness: '40', SharpenRadius: '+1.0' }), raw);

    expect(flagsFor(flags, /^Sharp/)).toEqual({ Sharpness: moved('sharpening'), SharpenRadius: atRest });
  });
});

describe('black and white', () => {
  it("turns the treatment on with the sidecar's mix, and keeps HSL's values without applying them", () => {
    const { parts, flags } = importLightroom(
      settingsOf({ ConvertToGrayscale: 'True', GrayMixerRed: '-12', GrayMixerBlue: '+30', HueAdjustmentRed: '+9' }),
      raw,
    );

    expect(parts.colour).toMatchObject({ blackAndWhite: true, mixRed: -12, mixBlue: 30, hueRed: 9, saturation: 0 });
    expect(flagsFor(flags, /Gray|Hue/)).toEqual({
      ConvertToGrayscale: ['approximated', { code: 'black-and-white' }],
      GrayMixerRed: moved('black-and-white-mix'),
      GrayMixerBlue: moved('black-and-white-mix'),
      HueAdjustmentRed: ['exact', { code: 'ignored-in-black-and-white' }],
    });
  });
});

describe('settings beyond what a field takes', () => {
  it('limits a value to the field and says what it was limited to', () => {
    const { parts, flags } = importLightroom(settingsOf({ Sharpness: '180' }), raw);

    expect(parts.detail.sharpenAmount).toBe(PART_SCHEMAS.detail.sharpenAmount.max);
    expect(flagsFor(flags, /^Sharpness$/)).toEqual({
      Sharpness: [
        'approximated',
        { code: 'develop', control: 'sharpening', limitedTo: PART_SCHEMAS.detail.sharpenAmount.max },
      ],
    });
  });

  it('keeps the parametric splits apart when a sidecar has them meeting, so the edit still renders', () => {
    const { parts } = importLightroom(
      settingsOf({ ParametricShadows: '+10', ParametricShadowSplit: '50', ParametricMidtoneSplit: '50' }),
      raw,
    );

    expect(parts.light.curveShadowSplit).toBeLessThan(parts.light.curveMidtoneSplit);
    expect(parts.light.curveMidtoneSplit).toBeLessThan(parts.light.curveHighlightSplit);
  });

  it("drops a vignette style that is not one of Lightroom's three", () => {
    const { parts, flags } = importLightroom(
      settingsOf({ PostCropVignetteAmount: '-10', PostCropVignetteStyle: '7' }),
      raw,
    );

    expect(parts.effects.vignetteStyle).toBe(PART_SCHEMAS.effects.vignetteStyle.default);
    expect(flagsFor(flags, /Style/)).toEqual({
      PostCropVignetteStyle: ['dropped', { code: 'not-a-number', value: '7' }],
    });
  });
});
