import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseCrs, type CrsSettings, type XmpValue } from './crs.js';
import { crsDigest } from './digest.js';
import { flagsToShow, importLightroom, isLightroomEdit, needsAsShotWhite, type ImportFlag } from './import.js';
import { PART_SCHEMAS } from '../edit.js';
import { MASK_LIMITS } from '../mask-limits.js';
import type { MaskComp } from '../masks.js';
import { chromaticityOf } from './white-balance.js';

// crs: blocks laid out as Lightroom writes them, with invented values (fixtures/lightroom/README.md).
const fixture = (name: string) =>
  parseCrs(readFileSync(new URL(`../fixtures/lightroom/${name}.xmp`, import.meta.url), 'utf8')) as CrsSettings;

/** An as-shot white near D50, as a raw's might be. */
const AS_SHOT = { x: 0.3457, y: 0.3585 };
const raw = { raw: true, asShotWhite: AS_SHOT };

const kindOf = (flags: ImportFlag[], setting: string) => flags.find((flag) => flag.setting === setting)?.kind;
const reasonOf = (flags: ImportFlag[], setting: string) => flags.find((flag) => flag.setting === setting)?.reason;

describe("importLightroom on Lightroom's sidecar layouts", () => {
  it('a VSCO Kodak Gold edit with masks: Adobe Standard with the sliders kept, flagged', () => {
    const { parts, flags } = importLightroom(fixture('vsco-kodak-gold-masks'), raw);

    expect(parts.cameraProfile).toEqual({ name: 'Adobe Standard' });
    expect(reasonOf(flags, 'CameraProfile')).toEqual({ code: 'profile-vsco', profile: 'Kodak Gold 100 - N' });
    expect(reasonOf(flags, 'PaintBasedCorrections')).toEqual({ code: 'masks', count: 1 });
    expect(reasonOf(flags, 'Highlights2012')).toEqual({ code: 'slider', setting: 'Highlights2012', limitedTo: null });
    expect(parts.light).toMatchObject({
      temperature: 6504,
      tint: 0,
      exposure: 0,
      highlights: -70,
      shadows: 25,
      whites: -30,
      blacks: 10,
    });
    expect(parts.colour).toMatchObject({ vibrance: 0, saturation: -6 });
    expect(parts.grain).toMatchObject({ amount: 15, size: 35, roughness: 55 });
    expect(parts.film.stock).toBeNull();

    expect(kindOf(flags, 'CameraProfile')).toBe('approximated');
    for (const setting of [
      'Highlights2012',
      'Shadows2012',
      'Whites2012',
      'Blacks2012',
      'Saturation',
      'GrainAmount',
      'RedHue',
      'Clarity2012',
      'ToneCurvePV2012',
      'SaturationAdjustmentRed',
    ]) {
      expect(kindOf(flags, setting), setting).toBe('approximated');
    }
    for (const setting of ['WhiteBalance', 'Temperature', 'Tint', 'Exposure2012', 'Version', 'RawFileName']) {
      expect(kindOf(flags, setting), setting).toBe('exact');
    }
    // Nothing in this edit is lost: its curve, HSL, calibration, clarity and masks all have controls now.
    expect(flags.filter((flag) => flag.kind === 'dropped')).toEqual([]);
  });

  it('VSCO Tri-X⁺¹ also sets black and white; Lightroom ignores saturation and vibrance then', () => {
    const { parts, flags } = importLightroom(fixture('vsco-tri-x'), raw);

    expect(parts.cameraProfile.name).toBe('Adobe Standard');
    expect(parts.colour).toMatchObject({ blackAndWhite: true, mixBlue: -20, vibrance: 0, saturation: 0 });
    expect(parts.light).toMatchObject({ highlights: -25, shadows: 15, whites: -10 });
    expect(parts.grain).toMatchObject({ amount: 35, size: 30, roughness: 60 });
    expect(kindOf(flags, 'Saturation')).toBe('exact');
    expect(kindOf(flags, 'CameraProfile')).toBe('approximated');
    expect(kindOf(flags, 'ConvertToGrayscale')).toBe('approximated');
    expect(reasonOf(flags, 'CameraProfile')).toEqual({ code: 'profile-vsco', profile: 'TRI-X⁺¹ - N' });
    expect(reasonOf(flags, 'ConvertToGrayscale')).toEqual({ code: 'black-and-white' });
    expect(reasonOf(flags, 'GrayMixerBlue')).toEqual({
      code: 'develop',
      control: 'black-and-white-mix',
      limitedTo: null,
    });
    // Upright is on (Auto) in this sidecar: its transform is lost.
    expect(kindOf(flags, 'PerspectiveUpright')).toBe('dropped');
    expect(kindOf(flags, 'UprightTransform_0')).toBe('dropped');
  });

  it('ACR 4.4 falls back to Adobe Standard, flagged', () => {
    const { parts, flags } = importLightroom(fixture('acr-4-4'), raw);

    expect(parts.cameraProfile.name).toBe('Adobe Standard');
    expect(kindOf(flags, 'CameraProfile')).toBe('approximated');
    expect(reasonOf(flags, 'CameraProfile')).toEqual({ code: 'profile-acr', profile: 'ACR 4.4' });
    expect(parts.light).toMatchObject({ highlights: -45, shadows: 20, whites: -35, blacks: 5 });
  });

  it('"Adobe Adaptive (beta)" falls back to Adobe Standard, flagged, with its sliders kept', () => {
    const { parts, flags } = importLightroom(fixture('adobe-adaptive'), raw);

    expect(parts.cameraProfile.name).toBe('Adobe Standard');
    expect(kindOf(flags, 'Look')).toBe('approximated');
    expect(reasonOf(flags, 'Look')).toEqual({ code: 'profile-adaptive', profile: 'Adobe Adaptive (beta)' });
    expect(parts.colour).toMatchObject({ vibrance: 18, saturation: 7 });
    expect(parts.grain.amount).toBe(12);
  });

  it('the Adobe Color look is Adobe Color, approximated like the tone sliders', () => {
    const { parts, flags } = importLightroom(fixture('adobe-color-look'), raw);

    expect(parts.cameraProfile.name).toBe('Adobe Color');
    // Adobe's colour without Adobe's tone curve: close, not identical (the contract's camera profile).
    expect(kindOf(flags, 'Look')).toBe('approximated');
    expect(reasonOf(flags, 'Look')).toEqual({ code: 'look-adobe-color', amount: null });
    expect(parts.light).toMatchObject({
      exposure: 0.65,
      contrast: -40,
      highlights: -50,
      shadows: 30,
      whites: 0,
      blacks: 20,
    });
    for (const setting of ['Exposure2012', 'Contrast2012', 'Highlights2012', 'Shadows2012', 'Blacks2012']) {
      expect(kindOf(flags, setting), setting).toBe('approximated');
    }
    expect(kindOf(flags, 'Whites2012')).toBe('exact');
    for (const setting of ['Texture', 'Clarity2012', 'Dehaze']) {
      expect(kindOf(flags, setting), setting).toBe('approximated');
    }
    expect(kindOf(flags, 'GrainAmount')).toBe('exact');
  });

  it('accounts for every setting in the sidecar, each with a reason', () => {
    for (const name of [
      'vsco-kodak-gold-masks',
      'vsco-tri-x',
      'acr-4-4',
      'adobe-adaptive',
      'adobe-color-look',
      'curves-hsl-calibration',
      'detail-vignette-grade',
    ]) {
      const settings = fixture(name);
      const { flags } = importLightroom(settings, raw);
      const settingNames = new Set(
        [...Object.keys(settings.values), ...Object.keys(settings.lists)].map((key) => key.split('.')[0]),
      );
      expect(new Set(flags.map((flag) => flag.setting)), name).toEqual(settingNames);
      expect(flags.every((flag) => typeof flag.reason.code === 'string')).toBe(true);
    }
  });
});

describe('white balance', () => {
  it('converts a custom white balance against the as-shot white, approximated', () => {
    const { parts, flags } = importLightroom(fixture('custom-white-balance'), raw);

    // 5600 K, tint +12, against a near-D50 as-shot white (about 5000 K): warmer than as shot.
    // Worked by hand from published values: as shot at D50 (5003 K, tint +9.9), Lightroom at 5600 K,
    // tint +12. 10⁶/5600 − 10⁶/5003 = −21.3 mired from 6504 K is 7550 K; (12 − 9.9) × 10⁴/3000 = +7.
    expect(Math.abs(parts.light.temperature - 7550)).toBeLessThan(15);
    // On the slider's own step, so the control shows what is saved.
    expect(parts.light.temperature % PART_SCHEMAS.light.temperature.step!).toBe(0);
    expect(Math.abs(parts.light.tint - 7)).toBeLessThan(2);
    for (const setting of ['WhiteBalance', 'Temperature', 'Tint']) {
      expect(kindOf(flags, setting), setting).toBe('approximated');
    }
  });

  it("leaves the edit as shot when Lightroom's Temperature and Tint are the as-shot white's", () => {
    const settings: CrsSettings = {
      values: { WhiteBalance: 'Custom', Temperature: '4000', Tint: '+12' },
      lists: {},
      structs: {},
    };
    const asShotWhite = chromaticityOf({ temperature: 4000, tint: 12 });

    const { parts } = importLightroom(settings, { raw: true, asShotWhite });

    expect(parts.light.temperature).toBe(6504);
    expect(parts.light.tint).toBe(0);
  });

  it('is cooler than as shot when Lightroom is set below the as-shot temperature', () => {
    const settings: CrsSettings = {
      values: { WhiteBalance: 'Custom', Temperature: '3000', Tint: '0' },
      lists: {},
      structs: {},
    };

    const { parts } = importLightroom(settings, {
      raw: true,
      asShotWhite: chromaticityOf({ temperature: 5000, tint: 0 }),
    });

    expect(parts.light.temperature).toBeLessThan(6504);
  });

  it('drops a custom white balance it cannot convert, and leaves it as shot', () => {
    const withoutWhite = importLightroom(fixture('custom-white-balance'), { raw: true, asShotWhite: null });
    expect(withoutWhite.parts.light).toMatchObject({ temperature: 6504, tint: 0 });
    expect(kindOf(withoutWhite.flags, 'Temperature')).toBe('dropped');

    const nonRaw = importLightroom(
      {
        values: { WhiteBalance: 'Custom', IncrementalTemperature: '+20', IncrementalTint: '-5' },
        lists: {},
        structs: {},
      },
      { raw: false, asShotWhite: null },
    );
    expect(kindOf(nonRaw.flags, 'IncrementalTemperature')).toBe('dropped');
  });
});

describe('camera profile', () => {
  const profile = (values: Record<string, string>, isRaw = true) =>
    importLightroom({ values, lists: {}, structs: {} }, { raw: isRaw, asShotWhite: null });

  it.each([
    ['Adobe Standard', 'Adobe Standard', 'approximated', 'profile-adobe'],
    ['Adobe Color', 'Adobe Color', 'approximated', 'profile-adobe'],
    ['Embedded', null, 'exact', 'profile-embedded'],
    ['Camera Standard', 'Adobe Standard', 'approximated', 'profile-camera-matching'],
    ['Fuji Superia 800 N', 'Adobe Standard', 'approximated', 'profile-vsco'],
    ['ACR 3.7', 'Adobe Standard', 'approximated', 'profile-acr'],
    ['Adobe Adaptive (beta)', 'Adobe Standard', 'approximated', 'profile-adaptive'],
    ['A home-made profile', 'Adobe Standard', 'approximated', 'profile-other'],
  ] as const)('%s is %s, %s (%s)', (name, expected, kind, code) => {
    const { parts, flags } = profile({ CameraProfile: name });
    expect(parts.cameraProfile.name).toBe(expected);
    expect(kindOf(flags, 'CameraProfile')).toBe(kind);
    expect(reasonOf(flags, 'CameraProfile')?.code).toBe(code);
  });

  it('a raw with no profile named is Camera default, approximated; a JPEG, exact', () => {
    expect(kindOf(profile({ Exposure2012: '+1' }).flags, 'CameraProfile')).toBe('approximated');
    expect(kindOf(profile({ Exposure2012: '+1' }, false).flags, 'CameraProfile')).toBe('exact');
  });

  it('drops a creative look and keeps the camera profile under it', () => {
    const { parts, flags } = profile({ CameraProfile: 'Adobe Standard', 'Look.Name': 'Vintage 07' });
    expect(parts.cameraProfile.name).toBe('Adobe Standard');
    expect(kindOf(flags, 'Look')).toBe('dropped');
  });
});

describe('the rest of the import', () => {
  it("treats Upright's record as inert while Upright is off", () => {
    const { flags } = importLightroom(
      { values: { PerspectiveUpright: '0', UprightTransform_0: '1,0,0,0,1,0,0,0,1' }, lists: {}, structs: {} },
      { raw: true, asShotWhite: null },
    );
    expect(kindOf(flags, 'UprightTransform_0')).toBe('exact');
  });

  it('limits a value beyond the field and says so', () => {
    const { parts, flags } = importLightroom(
      { values: { Exposure2012: '+6.00', Contrast2012: '+20' }, lists: {}, structs: {} },
      { raw: true, asShotWhite: null },
    );
    expect(parts.light.exposure).toBe(5);
    expect(parts.light.contrast).toBe(20);
    expect(kindOf(flags, 'Exposure2012')).toBe('approximated');
    expect(flags.find((flag) => flag.setting === 'Exposure2012')?.reason).toEqual({
      code: 'slider',
      setting: 'Exposure2012',
      limitedTo: 5,
    });
    expect(flags.find((flag) => flag.setting === 'Contrast2012')?.reason).toEqual({
      code: 'slider',
      setting: 'Contrast2012',
      limitedTo: null,
    });
  });

  it('drops a Process 2010 slider from a Process 2010 edit, and ignores it in a Process 2012 one', () => {
    const old = importLightroom(
      { values: { ProcessVersion: '5.7', Exposure: '+0.50' }, lists: {}, structs: {} },
      { raw: true, asShotWhite: null },
    );
    expect(kindOf(old.flags, 'Exposure')).toBe('dropped');
    expect(kindOf(old.flags, 'ProcessVersion')).toBe('approximated');

    const modern = importLightroom(
      { values: { ProcessVersion: '6.7', Exposure: '+0.50' }, lists: {}, structs: {} },
      { raw: true, asShotWhite: null },
    );
    expect(kindOf(modern.flags, 'Exposure')).toBe('exact');
  });

  it('shows approximated flags before dropped ones, and never exact ones', () => {
    // An edit with both: its sliders are approximated, its Auto Upright has no control yet.
    const shown = flagsToShow(importLightroom(fixture('vsco-tri-x'), raw).flags);
    const kinds = shown.map((flag) => flag.kind);
    expect(kinds).not.toContain('exact');
    expect(kinds).toContain('dropped');
    expect(kinds.lastIndexOf('approximated')).toBeLessThan(kinds.indexOf('dropped'));
  });
});

describe('isLightroomEdit', () => {
  it('needs HasSettings, and refuses a file whose settings are already applied', () => {
    expect(isLightroomEdit(fixture('vsco-tri-x'))).toBe(true);
    expect(isLightroomEdit(fixture('no-settings'))).toBe(false);
    expect(isLightroomEdit({ values: { HasSettings: 'True', AlreadyApplied: 'True' }, lists: {}, structs: {} })).toBe(
      false,
    );
    expect(isLightroomEdit(null)).toBe(false);
  });
});

describe('crsDigest', () => {
  const text = readFileSync(new URL('../fixtures/lightroom/vsco-tri-x.xmp', import.meta.url), 'utf8');

  it('ignores layout: attributes rewritten as elements give the same digest', () => {
    const asElements = text.replace(
      /<rdf:Description rdf:about="" xmlns:crs="([^"]*)"([^>]*?)\/>/,
      (_, uri: string, attributes: string) =>
        `<rdf:Description rdf:about="" xmlns:crs="${uri}">${[...attributes.matchAll(/crs:(\w+)="([^"]*)"/g)]
          .map(([, key, value]) => `<crs:${key}>${value}</crs:${key}>`)
          .reverse()
          .join('')}</rdf:Description>`,
    );
    expect(asElements).not.toBe(text);
    expect(crsDigest(parseCrs(asElements)!)).toBe(crsDigest(parseCrs(text)!));
  });

  it("ignores Lightroom's version and the file name, and changes with any setting", () => {
    const base = crsDigest(parseCrs(text)!);
    expect(crsDigest(parseCrs(text.replace('crs:Version="9.1.1"', 'crs:Version="16.0"'))!)).toBe(base);
    expect(crsDigest(parseCrs(text.replace('crs:RawFileName="FRAME_0102.NEF"', 'crs:RawFileName="X.NEF"'))!)).toBe(
      base,
    );
    expect(crsDigest(parseCrs(text.replace('crs:Highlights2012="-25"', 'crs:Highlights2012="-26"'))!)).not.toBe(base);
  });

  it('changes when a mask inside a correction changes', () => {
    const masks = readFileSync(new URL('../fixtures/lightroom/vsco-kodak-gold-masks.xmp', import.meta.url), 'utf8');
    const moved = masks.replace(/crs:Radius="([^"]*)"/, 'crs:Radius="0.5"');
    expect(moved).not.toBe(masks);
    expect(crsDigest(parseCrs(moved)!)).not.toBe(crsDigest(parseCrs(masks)!));
  });
});

describe('needsAsShotWhite', () => {
  it('is true only for a raw whose white balance is not as shot', () => {
    expect(needsAsShotWhite(fixture('custom-white-balance'), { raw: true })).toBe(true);
    expect(needsAsShotWhite(fixture('custom-white-balance'), { raw: false })).toBe(false);
    expect(needsAsShotWhite(fixture('vsco-tri-x'), { raw: true })).toBe(false);
  });
});

describe('the white balance the engine cannot reach', () => {
  // As shot under CIE illuminant A (2856 K, tint 0), worked by hand from the contract: the edit's
  // tint is Lightroom's × 10⁴/3000, so its ±100 is Lightroom's ±30.
  const A = { x: 0.447_57, y: 0.407_45 };
  const at = (temperature: string, tint: string) =>
    importLightroom(
      { values: { WhiteBalance: 'Custom', Temperature: temperature, Tint: tint }, lists: {}, structs: {} },
      { raw: true, asShotWhite: A },
    );

  it('converts within reach as an ordinary approximation', () => {
    const { parts, flags } = at('3500', '+15');
    expect(parts.light.tint).toBe(50);
    expect(reasonOf(flags, 'Tint')?.code).toBe('white-balance-converted');
  });

  it("cuts a tint beyond Lightroom's ±30 and says by how much, in Lightroom's steps", () => {
    const { parts, flags } = at('2856', '+45');
    expect(parts.light.tint).toBe(100);
    expect(kindOf(flags, 'Tint')).toBe('approximated');
    expect(reasonOf(flags, 'Tint')).toMatchObject({ code: 'white-balance-limited', tintCut: 15, kelvinFrom: null });
  });

  it('cuts a temperature beyond 12000 K relative and says from what to what', () => {
    // 10⁶/5000 − 10⁶/2856 = −150.1 mired: 10⁶ / (153.75 − 150.1) is far beyond 12000 K.
    const { parts, flags } = at('5000', '0');
    expect(parts.light.temperature).toBe(12_000);
    expect(reasonOf(flags, 'Temperature')).toMatchObject({
      code: 'white-balance-limited',
      kelvinTo: 12_000,
      tintCut: null,
    });
  });
});

describe('a slider at a value the contract says renders exactly', () => {
  it('takes Saturation −100 as exact: grey is grey', () => {
    const { flags } = importLightroom(
      { values: { Saturation: '-100', Vibrance: '+20' }, lists: {}, structs: {} },
      { raw: true, asShotWhite: null },
    );
    expect(kindOf(flags, 'Saturation')).toBe('exact');
    expect(kindOf(flags, 'Vibrance')).toBe('approximated');
  });
});

describe('masks', () => {
  const PHOTO = { width: 3000, height: 2000 };
  const groups = () => importLightroom(fixture('mask-groups'), { ...raw, photo: PHOTO });
  const flagged = (flags: ImportFlag[], prefix: string) =>
    flags.filter((flag) => flag.setting.startsWith(prefix)).map(({ kind, reason }) => ({ kind, reason }));

  it("imports Process 2012's brush and radial filter with their settings", () => {
    const { parts, flags } = importLightroom(fixture('vsco-kodak-gold-masks'), raw);

    expect(parts.masks).toEqual([
      {
        id: 'lr-radial-0',
        name: 'Radial gradient 1',
        visible: true,
        amount: 100,
        adj: { exposure: 1.2 },
        // The old Radial Filter works outside its ellipse unless Flipped.
        comps: [
          {
            id: 'lr-radial-0-c0',
            kind: 'radial',
            op: 'add',
            invert: true,
            c: { x: 0.5, y: 0.5 },
            rx: 0.4,
            ry: 0.4,
            angle: 0,
            feather: 50,
          },
        ],
      },
      {
        id: 'lr-brush-0',
        name: 'Brush 1',
        visible: true,
        amount: 100,
        adj: { exposure: -2 },
        comps: [
          {
            id: 'lr-brush-0-c0',
            kind: 'brush',
            op: 'add',
            invert: false,
            strokes: [
              {
                // Radius 0.1 of the longer edge; CenterWeight 0 is fully feathered.
                size: 40,
                feather: 100,
                flow: 100,
                density: 100,
                erase: false,
                pts: [
                  { x: 0.25, y: 0.25 },
                  { x: 0.3, y: 0.25 },
                ],
              },
            ],
          },
        ],
      },
    ]);
    expect(flagged(flags, 'CircularGradientBasedCorrections')).toEqual([
      { kind: 'approximated', reason: { code: 'masks', count: 1 } },
    ]);
    expect(flagged(flags, 'PaintBasedCorrections')).toEqual([
      { kind: 'approximated', reason: { code: 'masks', count: 1 } },
    ]);
  });

  it('drops a range component and keeps the rest of its mask, flagged', () => {
    const { parts, flags } = groups();

    expect(parts.masks[0]).toEqual({
      id: 'lr-mask-0',
      name: 'Sky',
      visible: true,
      amount: 100,
      adj: { exposure: -0.5, contrast: 20, highlights: -40, temp: -15, dehaze: 30, noise: 25 },
      comps: [
        { id: 'lr-mask-0-c0', kind: 'linear', op: 'add', invert: false, a: { x: 0.5, y: 0.2 }, b: { x: 0.5, y: 0.6 } },
      ],
    });
    expect(flagged(flags, 'MaskGroupBasedCorrections[0]')).toEqual([
      { kind: 'dropped', reason: { code: 'mask-range', mask: 'Sky', range: 'luminance' } },
    ]);
  });

  it('imports an AI mask empty, with its settings kept, flagged', () => {
    const { parts, flags } = groups();

    expect(parts.masks[1]).toEqual({
      id: 'lr-mask-1',
      name: 'Subject 1',
      visible: true,
      amount: 100,
      adj: { exposure: 0.4, clarity: 15, colourHue: 40, colourSat: 30 },
      comps: [],
    });
    expect(flagged(flags, 'MaskGroupBasedCorrections[1]')).toEqual([
      { kind: 'dropped', reason: { code: 'mask-ai', mask: 'Subject 1' } },
    ]);
  });

  it("imports a mask group's brush, turned radial and gradient with their operations and settings", () => {
    const { parts, flags } = groups();

    expect(parts.masks[2]).toEqual({
      id: 'lr-mask-2',
      name: 'Dodge',
      visible: false,
      amount: 100,
      adj: { exposure: 1, shadows: 35, hue: 90, sharpness: 40 },
      comps: [
        {
          id: 'lr-mask-2-c0',
          kind: 'brush',
          op: 'add',
          invert: false,
          strokes: [
            {
              size: 20,
              feather: 50,
              flow: 50,
              density: 80,
              erase: false,
              pts: [
                { x: 0.2, y: 0.3 },
                { x: 0.25, y: 0.32 },
                { x: 0.3, y: 0.36 },
              ],
            },
            {
              size: 10,
              feather: 0,
              flow: 100,
              density: 100,
              erase: true,
              pts: [
                { x: 0.24, y: 0.31 },
                { x: 0.26, y: 0.33 },
              ],
            },
          ],
        },
        // Lightroom's corners are the box's turned by the angle: on 3000 × 2000, half-diagonal
        // (300, 400) px at 90° is radii of 400 and 300 px.
        {
          id: 'lr-mask-2-c1',
          kind: 'radial',
          op: 'subtract',
          invert: false,
          c: { x: 0.5, y: 0.5 },
          rx: 0.133_333,
          ry: 0.15,
          angle: 90,
          feather: 20,
        },
        // Lightroom writes Intersect as an inverted component subtracted.
        {
          id: 'lr-mask-2-c2',
          kind: 'linear',
          op: 'intersect',
          invert: false,
          a: { x: 0.1, y: 0.5 },
          b: { x: 0.9, y: 0.5 },
        },
      ],
    });
    expect(flagged(flags, 'MaskGroupBasedCorrections[2]')).toEqual([
      { kind: 'dropped', reason: { code: 'mask-settings', mask: 'Dodge', settings: ['LocalGrain'] } },
      { kind: 'approximated', reason: { code: 'mask-amount', mask: 'Dodge', amount: 150, limitedTo: 100 } },
    ]);
    expect(reasonOf(flags, 'MaskGroupBasedCorrections')).toEqual({ code: 'masks', count: 3 });
    expect(kindOf(flags, 'MaskGroupBasedCorrections')).toBe('approximated');
  });

  it("says so when a turned radial is placed without the photo's shape", () => {
    const { parts, flags } = importLightroom(fixture('mask-groups'), raw);

    expect(flagged(flags, 'MaskGroupBasedCorrections[2].photo')).toEqual([
      { kind: 'approximated', reason: { code: 'mask-photo-size', mask: 'Dodge' } },
    ]);
    expect(parts.masks[2].comps[1]).toMatchObject({ kind: 'radial', angle: 90 });
    expect(flagged(groups().flags, 'MaskGroupBasedCorrections[2].photo')).toEqual([]);
  });

  it("lists a mask's flags after its container's, and shows only what was approximated or lost", () => {
    const { flags } = groups();
    const settings = flags.map((flag) => flag.setting);

    expect(settings.indexOf('MaskGroupBasedCorrections[0].range.luminance')).toBe(
      settings.indexOf('MaskGroupBasedCorrections') + 1,
    );
    const shown = flagsToShow(flags).map((flag) => flag.reason.code);
    expect(shown.filter((code) => code.startsWith('mask'))).toEqual([
      'masks',
      'mask-amount',
      'mask-range',
      'mask-ai',
      'mask-settings',
    ]);
  });

  it("turns Lightroom's positions, which are the sensor's, into the turned photograph", () => {
    // A portrait frame: the sensor's 3000 × 2000 image turned a quarter turn clockwise (orientation 6).
    const upright = importLightroom(fixture('mask-groups'), {
      ...raw,
      photo: { width: 2000, height: 3000 },
      cameraOrientation: 6,
    });
    const [sky, , dodge] = upright.parts.masks;

    // (x, y) on the sensor is (1 − y, x) after a quarter turn clockwise.
    expect(sky.comps[0]).toMatchObject({ kind: 'linear', a: { x: 0.8, y: 0.5 }, b: { x: 0.4, y: 0.5 } });
    const [brush, radial, linear] = dodge.comps as [
      Extract<MaskComp, { kind: 'brush' }>,
      Extract<MaskComp, { kind: 'radial' }>,
      Extract<MaskComp, { kind: 'linear' }>,
    ];
    expect(brush.strokes[0].pts[0]).toEqual({ x: 0.7, y: 0.2 });
    expect(brush.strokes[0].size).toBe(20);
    // The radii keep their pixel lengths (400 and 300 px) and swap which edge they are a share of.
    expect(radial).toMatchObject({ c: { x: 0.5, y: 0.5 }, rx: 0.15, ry: 0.133_333, angle: 90 });
    expect(linear).toMatchObject({ a: { x: 0.5, y: 0.1 }, b: { x: 0.5, y: 0.9 } });

    // A mirrored orientation flips left and right after its turns: orientation 2 is the mirror alone.
    const mirrored = importLightroom(fixture('mask-groups'), { ...raw, photo: PHOTO, cameraOrientation: 2 });
    expect(mirrored.parts.masks[2].comps[2]).toMatchObject({ a: { x: 0.9, y: 0.5 }, b: { x: 0.1, y: 0.5 } });
    expect(mirrored.parts.masks[2].comps[1]).toMatchObject({ angle: -90 });
  });

  it('places masks as Lightroom shows a photograph turned there, and gives that turn to the crop', () => {
    // The camera wrote orientation 1 and Lightroom shows 6: the engine's photograph is the sensor's.
    const turnedThere = importLightroom(
      { ...fixture('mask-groups'), orientation: 6 },
      { ...raw, photo: { width: 3000, height: 2000 }, cameraOrientation: 1 },
    );
    const turnedByCamera = importLightroom(fixture('mask-groups'), {
      ...raw,
      photo: { width: 2000, height: 3000 },
      cameraOrientation: 6,
    });

    expect(turnedThere.parts.crop).toMatchObject({ quarterTurns: 1, mirror: false });
    expect(turnedByCamera.parts.crop).toMatchObject({ quarterTurns: 0, mirror: false });
    expect(turnedThere.parts.masks).toEqual(turnedByCamera.parts.masks);
  });

  it('an edit without local corrections has no masks', () => {
    expect(importLightroom(fixture('vsco-tri-x'), raw).parts.masks).toEqual([]);
  });

  describe('what the engine does not take as it is', () => {
    const paint = {
      What: 'Mask/Paint',
      MaskValue: '1',
      Radius: '0.05',
      Flow: '1',
      CenterWeight: '0',
      Dabs: ['d 0.2 0.3', 'd 0.3 0.3'],
    };
    const corrections = (list: XmpValue[]): CrsSettings => ({
      values: { HasSettings: 'True' },
      lists: {},
      structs: { MaskGroupBasedCorrections: list },
    });

    it('keeps moiré and defringe in the mask and flags them dropped: the engine does not render them yet', () => {
      const { parts, flags } = importLightroom(
        corrections([
          {
            CorrectionName: 'Shirt',
            CorrectionAmount: '1',
            LocalExposure2012: '0.25',
            LocalMoire: '0.4',
            LocalDefringe: '0.2',
            CorrectionMasks: [paint],
          },
        ]),
        raw,
      );

      expect(parts.masks[0].adj).toEqual({ exposure: 1, moire: 40, defringe: 20 });
      expect(flagged(flags, 'MaskGroupBasedCorrections[0].unrendered')).toEqual([
        {
          kind: 'dropped',
          reason: { code: 'mask-unrendered', mask: 'Shirt', settings: ['LocalDefringe', 'LocalMoire'] },
        },
      ]);
    });

    it('keeps masks beyond what the engine takes, and says they will be rendered thinned', () => {
      const one = {
        CorrectionName: 'Dodge',
        CorrectionAmount: '1',
        LocalExposure2012: '0.25',
        CorrectionMasks: [paint],
      };
      const many = Array.from({ length: MASK_LIMITS.masks + 1 }, () => one);

      const past = importLightroom(corrections(many), raw);
      const within = importLightroom(corrections(many.slice(1)), raw);

      expect(past.parts.masks).toHaveLength(MASK_LIMITS.masks + 1);
      expect(flagged(past.flags, 'MaskGroupBasedCorrections[limits]')).toEqual([
        { kind: 'approximated', reason: { code: 'mask-limits', limit: 'masks' } },
      ]);
      expect(flagged(within.flags, 'MaskGroupBasedCorrections[limits]')).toEqual([]);
    });
  });
});
