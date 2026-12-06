import { describe, expect, it } from 'vitest';
import { FILM_HALATION_OFF, orderedSplits, SPLIT_GAP, splitRange } from './develop-request.js';
import { newEdit, PART_SCHEMAS } from './edit.js';
import { toEngineRequest } from './engine-request.js';

const edited = () => newEdit({ id: 'e', name: 'n' });

describe('the version-3 groups of the engine request', () => {
  it("sends presence with the light group, in Lightroom's numbers", () => {
    const edit = edited();
    Object.assign(edit.parts.light, { texture: 15, clarity: -20, dehaze: 8 });

    expect(toEngineRequest(edit).light).toMatchObject({ texture: 15, clarity: -20, dehaze: 8 });
  });

  it('sends the tone curve: the parametric regions with their splits, and each point curve as it is', () => {
    const edit = edited();
    Object.assign(edit.parts.light, {
      curveShadows: -12,
      curveDarks: 8,
      curveLights: 4,
      curveHighlights: 15,
      curveShadowSplit: 14,
      curveMidtoneSplit: 60,
      curveHighlightSplit: 80,
      curveRgb: [
        [0, 20],
        [128, 140],
        [255, 240],
      ],
      curveBlue: [
        [0, 0],
        [200, 180],
        [255, 170],
      ],
    });

    expect(toEngineRequest(edit).curve).toEqual({
      enabled: true,
      parametric: {
        shadows: -12,
        darks: 8,
        lights: 4,
        highlights: 15,
        shadowSplit: 14,
        midtoneSplit: 60,
        highlightSplit: 80,
      },
      point: {
        rgb: [
          [0, 20],
          [128, 140],
          [255, 240],
        ],
        red: [
          [0, 0],
          [255, 255],
        ],
        green: [
          [0, 0],
          [255, 255],
        ],
        blue: [
          [0, 0],
          [200, 180],
          [255, 170],
        ],
      },
    });
  });

  it('sends HSL, the mix, split toning and calibration from the colour part', () => {
    const edit = edited();
    Object.assign(edit.parts.colour, {
      hueRed: 6,
      hueMagenta: -9,
      saturationOrange: 12,
      luminanceBlue: -40,
      blackAndWhite: true,
      mixRed: -12,
      mixAqua: 30,
      splitShadowHue: 220,
      splitShadowSaturation: 18,
      splitHighlightHue: 45,
      splitHighlightSaturation: 7,
      splitBalance: -20,
      calibrationShadowTint: -2,
      calibrationRedHue: 20,
      calibrationGreenSaturation: -5,
      calibrationBlueSaturation: 15,
    });
    const none = { red: 0, orange: 0, yellow: 0, green: 0, aqua: 0, blue: 0, purple: 0, magenta: 0 };

    const request = toEngineRequest(edit);

    expect(request.hsl).toEqual({
      enabled: true,
      hue: { ...none, red: 6, magenta: -9 },
      saturation: { ...none, orange: 12 },
      luminance: { ...none, blue: -40 },
    });
    expect(request.blackAndWhite).toEqual({ enabled: true, ...none, red: -12, aqua: 30 });
    expect(request.splitToning).toEqual({
      enabled: true,
      shadowHue: 220,
      shadowSaturation: 18,
      highlightHue: 45,
      highlightSaturation: 7,
      balance: -20,
    });
    expect(request.calibration).toEqual({
      enabled: true,
      shadowTint: -2,
      redHue: 20,
      redSaturation: 0,
      greenHue: 0,
      greenSaturation: -5,
      blueHue: 0,
      blueSaturation: 15,
    });
  });

  it('sends sharpening and noise reduction from the detail part', () => {
    const edit = edited();
    Object.assign(edit.parts.detail, {
      sharpenAmount: 60,
      sharpenRadius: 1.3,
      sharpenDetail: 35,
      sharpenMasking: 20,
      noiseLuminance: 25,
      noiseLuminanceDetail: 60,
      noiseLuminanceContrast: 10,
      noiseColour: 30,
      noiseColourDetail: 45,
      noiseColourSmoothness: 55,
    });

    const request = toEngineRequest(edit);

    expect(request.sharpening).toEqual({ enabled: true, amount: 60, radius: 1.3, detail: 35, masking: 20 });
    expect(request.noiseReduction).toEqual({
      enabled: true,
      luminance: 25,
      luminanceDetail: 60,
      luminanceContrast: 10,
      colour: 30,
      colourDetail: 45,
      colourSmoothness: 55,
    });
  });

  it('sends the vignette from the effects part, its style by name', () => {
    const edit = edited();
    Object.assign(edit.parts.effects, {
      vignetteAmount: -25,
      vignetteMidpoint: 40,
      vignetteRoundness: 10,
      vignetteFeather: 60,
      vignetteHighlights: 30,
      vignetteStyle: 'paint-overlay',
    });

    expect(toEngineRequest(edit).vignette).toEqual({
      enabled: true,
      amount: -25,
      midpoint: 40,
      roundness: 10,
      feather: 60,
      highlights: 30,
      style: 'paint-overlay',
    });
  });

  it("leaves every version-3 group at the contract's defaults for a new edit, so it renders as before", () => {
    const request = toEngineRequest(edited());

    expect(request.requestVersion).toBe(3);
    expect(request.blackAndWhite.enabled).toBe(false);
    expect(request.sharpening).toEqual({ enabled: true, amount: 0, radius: 1, detail: 25, masking: 0 });
    expect(request.noiseReduction.colour).toBe(0);
    expect(request.effects).toEqual({ enabled: true, halation: { amount: 0, radius: 150, colour: 0 } });
    expect(request.vignette.style).toBe('highlight-priority');
  });
});

describe('panel switches', () => {
  it("switches every group a panel holds with the panel's one switch", () => {
    const edit = edited();
    for (const part of ['light', 'colour', 'detail', 'effects'] as const) {
      edit.parts[part].enabled = false;
    }

    const request = toEngineRequest(edit);

    expect({
      light: request.light.enabled,
      curve: request.curve.enabled,
      colour: request.colour.enabled,
      hsl: request.hsl.enabled,
      splitToning: request.splitToning.enabled,
      calibration: request.calibration.enabled,
      sharpening: request.sharpening.enabled,
      noiseReduction: request.noiseReduction.enabled,
      vignette: request.vignette.enabled,
      effects: request.effects.enabled,
    }).toEqual({
      light: false,
      curve: false,
      colour: false,
      hsl: false,
      splitToning: false,
      calibration: false,
      sharpening: false,
      noiseReduction: false,
      vignette: false,
      effects: false,
    });
  });

  it('turns black and white off with the Colour panel, so the photograph is not left grey', () => {
    const edit = edited();
    edit.parts.colour.blackAndWhite = true;
    expect(toEngineRequest(edit).blackAndWhite.enabled).toBe(true);

    edit.parts.colour.enabled = false;

    expect(toEngineRequest(edit).blackAndWhite.enabled).toBe(false);
    expect(edit.parts.colour.blackAndWhite).toBe(true);
  });
});

describe("the Effects panel's halation", () => {
  const withFilm = () => {
    const edit = edited();
    Object.assign(edit.parts.film, { stock: 'portra400', halation: 1.5 });
    return edit;
  };

  it("adds nothing until it is set: the film keeps its own halation, and the film's slider", () => {
    const request = toEngineRequest(withFilm());

    expect(request.film.halation).toBe(1.5);
    expect(request.effects.halation).toEqual({ amount: 0, radius: 150, colour: 0 });
  });

  it("stands in for the film's own once set: ours in the engine's numbers, the film's turned off", () => {
    const edit = withFilm();
    Object.assign(edit.parts.effects, {
      ownHalation: true,
      halationAmount: 4.2,
      halationRadius: 180,
      halationColour: 0.25,
    });

    const request = toEngineRequest(edit);

    expect(request.effects.halation).toEqual({ amount: 4.2, radius: 180, colour: 0.25 });
    expect(request.film.halation).toBe(FILM_HALATION_OFF);
    expect(FILM_HALATION_OFF).toBe(-6);
  });

  it('gives the film its own halation back while the Effects panel is switched off', () => {
    const edit = withFilm();
    Object.assign(edit.parts.effects, { ownHalation: true, halationAmount: 4.2, enabled: false });

    const request = toEngineRequest(edit);

    expect(request.film.halation).toBe(1.5);
    expect(request.effects.enabled).toBe(false);
  });

  it('works with Film off', () => {
    const edit = edited();
    edit.parts.film.enabled = false;
    Object.assign(edit.parts.effects, {
      ownHalation: true,
      halationAmount: 12,
      halationRadius: 300,
      halationColour: 1,
    });

    expect(toEngineRequest(edit)).toMatchObject({
      film: { enabled: false },
      effects: { enabled: true, halation: { amount: 12, radius: 300, colour: 1 } },
    });
  });
});

describe("the parametric curve's splits", () => {
  const splits = (shadow: number, midtone: number, highlight: number) => ({
    curveShadowSplit: shadow,
    curveMidtoneSplit: midtone,
    curveHighlightSplit: highlight,
  });
  const { min, max } = PART_SCHEMAS.light.curveMidtoneSplit;

  it('lets one split move only as far as its neighbours, never onto them', () => {
    const light = splits(25, 50, 75);

    expect(splitRange(light, 'curveShadowSplit')).toEqual({ min, max: 50 - SPLIT_GAP });
    expect(splitRange(light, 'curveMidtoneSplit')).toEqual({ min: 25 + SPLIT_GAP, max: 75 - SPLIT_GAP });
    expect(splitRange(light, 'curveHighlightSplit')).toEqual({ min: 50 + SPLIT_GAP, max });
  });

  it('sends splits that are in order as they are', () => {
    expect(orderedSplits(splits(14, 60, 75))).toEqual({ shadowSplit: 14, midtoneSplit: 60, highlightSplit: 75 });
  });

  it.each([
    ['meeting', splits(50, 50, 50)],
    ['out of order', splits(80, 40, 10)],
    ['all at the top', splits(max, max, max)],
    ['all at the bottom', splits(min, min, min)],
  ])('sends splits that are %s strictly increasing and in range, as the engine requires', (_, light) => {
    const { shadowSplit, midtoneSplit, highlightSplit } = orderedSplits(light);

    expect(shadowSplit).toBeGreaterThanOrEqual(min);
    expect(midtoneSplit - shadowSplit).toBeGreaterThanOrEqual(SPLIT_GAP);
    expect(highlightSplit - midtoneSplit).toBeGreaterThanOrEqual(SPLIT_GAP);
    expect(highlightSplit).toBeLessThanOrEqual(max);
  });
});
