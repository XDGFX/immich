// A Lightroom edit as one of ours (ADR 0003). Every setting in the `crs:` block is accounted for:
// exact, approximated or dropped, each with a reason a person can read. Nothing is skipped silently.
//
// Exact or approximated is decided from what engine/request/README.md says each field does. A
// value whose effect the contract defines as none (exposure 0, white balance as shot, grain 0) is
// exact: no engine can render it differently. Any other value is approximated with its reason in
// APPROXIMATED, until the contract states that the field renders as Lightroom's does; then it moves
// to EXACT_WHEN_MOVED. Later tickets add their own controls here.
import {
  CAMERA_PROFILES,
  defaultParts,
  FORMAT_VERSION,
  type CameraProfileName,
  type Edit,
  type Parts,
} from '../edit.js';
import type { CrsSettings } from './crs.js';
import { crsDigest } from './digest.js';
import { AS_SHOT, relativeWhiteBalance, type Chromaticity } from './white-balance.js';

export type FlagKind = 'exact' | 'approximated' | 'dropped';

/** What became of one Lightroom setting. `setting` is its `crs:` name (a struct's, for Look). */
export type ImportFlag = { setting: string; kind: FlagKind; reason: string };

export type LightroomImport = {
  /** The edit's parts: every part not mapped below is at its default. */
  parts: Parts;
  /** One flag per setting in the sidecar, in the sidecar's order. */
  flags: ImportFlag[];
  /** The `crs:` digest, stored as `importedFrom` once the edit is first saved. */
  digest: string;
};

export type ImportContext = {
  /** Whether the original is a camera raw: Lightroom records white balance and profiles differently for one. */
  raw: boolean;
  /** The original's as-shot white, from the engine (`asShotWhite`, `GET /original`); null when unknown. */
  asShotWhite: Chromaticity | null;
};

/** Whether a sidecar's or file's `crs:` is a Lightroom edit at all. */
export const isLightroomEdit = (settings: CrsSettings | null): settings is CrsSettings =>
  settings !== null &&
  /^true$/i.test(settings.values.HasSettings ?? '') &&
  !/^true$/i.test(settings.values.AlreadyApplied ?? '');

const number = (text: string | undefined) => (text === undefined ? Number.NaN : Number(text.trim().replace(/^\+/, '')));

/** Process 2012, the first whose sliders (`Exposure2012`, …) these are, is version 6.7. */
const PROCESS_2012 = 6.7;

/** Lightroom defaults that are not 0, so an untouched value is not counted as a lost setting. */
const LIGHTROOM_DEFAULTS: Record<string, number> = {
  LuminanceNoiseReductionDetail: 50,
  LuminanceNoiseReductionContrast: 0,
  ColorNoiseReduction: 25,
  ColorNoiseReductionDetail: 50,
  ColorNoiseReductionSmoothness: 50,
  Sharpness: 40,
  SharpenRadius: 1,
  SharpenDetail: 25,
  VignetteMidpoint: 50,
  PostCropVignetteMidpoint: 50,
  PostCropVignetteFeather: 50,
  PostCropVignetteRoundness: 0,
  PostCropVignetteStyle: 1,
  PostCropVignetteHighlightContrast: 0,
  GrainSize: 25,
  GrainFrequency: 50,
  DefringePurpleHueLo: 30,
  DefringePurpleHueHi: 70,
  DefringeGreenHueLo: 40,
  DefringeGreenHueHi: 60,
  LensProfileDistortionScale: 100,
  LensProfileVignettingScale: 100,
  LensProfileChromaticAberrationScale: 100,
  PerspectiveScale: 100,
  ColorGradeBlending: 50,
  ParametricShadowSplit: 25,
  ParametricMidtoneSplit: 50,
  ParametricHighlightSplit: 75,
  CurveRefineSaturation: 100,
  UprightCenterNormX: 0.5,
  UprightCenterNormY: 0.5,
  UprightFocalLength35mm: 35,
  CropRight: 1,
  CropBottom: 1,
  // Process 2010 and older
  Brightness: 50,
  Contrast: 25,
  Shadows: 5,
};

const INACTIVE = new Set(['', '0', 'false', 'none', 'linear', 'lensdefaults', 'default', 'off', 'auto']);
const LINEAR_CURVE = '0, 0|255, 255';

const isDefault = (key: string, settings: CrsSettings) => {
  const list = settings.lists[key];
  if (list) {
    return list.length === 0 || list.join('|') === LINEAR_CURVE;
  }
  const text = settings.values[key];
  if (text === undefined) {
    // A struct, such as a creative profile's Look: never a default to drop silently.
    return !Object.keys(settings.values).some((field) => field.startsWith(`${key}.`));
  }
  const value = number(text);
  if (Number.isFinite(value)) {
    return value === (LIGHTROOM_DEFAULTS[key] ?? 0);
  }
  return INACTIVE.has(text.trim().toLowerCase());
};

/** Settings that record how Lightroom worked, not how the photo looks. */
const BOOKKEEPING = new Set([
  'Version',
  'CompatibleVersion',
  'HasSettings',
  'AlreadyApplied',
  'RawFileName',
  'CameraProfileDigest',
  'AutoWhiteVersion',
  'ToneCurveName',
  'ToneCurveName2012',
  'UUID',
  'PresetType',
  'Cluster',
  'Name',
  'ShortName',
  'SortName',
  'Group',
  'Description',
  'Copyright',
  'ContactInfo',
  'DefaultsSpecificToSerial',
  'DefaultsSpecificToISO',
  'OverrideLookVignette',
  'AutoGrayscaleMix',
  'LensProfileName',
  'LensProfileFilename',
  'LensProfileDigest',
  'LensProfileSetup',
  'LensProfileIsEmbedded',
  'CropConstrainToWarp',
  'CropUnit',
  'CropWidth',
  'CropHeight',
  'CropConstrainToUnitSquare',
  'HDREditMode',
  'PresetName',
]);

/** Process 2010 and older sliders: unused by a Process 2012 edit, lost from an older one. */
const LEGACY = new Set([
  'Exposure',
  'Shadows',
  'Brightness',
  'Contrast',
  'FillLight',
  'HighlightRecovery',
  'Clarity',
  'ToneCurve',
  'ToneCurveRed',
  'ToneCurveGreen',
  'ToneCurveBlue',
]);

/** Settings this editor has no control for yet, by what they are. Later tickets map them. */
const NOT_YET: { test: RegExp; reason: string }[] = [
  { test: /^(ToneCurvePV2012|Parametric)/, reason: 'Tone curves are not in the editor yet.' },
  { test: /^(Hue|Saturation|Luminance)Adjustment/, reason: 'HSL is not in the editor yet.' },
  { test: /^GrayMixer/, reason: 'The black-and-white mix is not in the editor yet.' },
  {
    test: /^(SplitToning|ColorGrade)/,
    reason: "Lightroom's colour grading is not mapped onto the Grade panel yet.",
  },
  { test: /^(ShadowTint|(Red|Green|Blue)(Hue|Saturation))$/, reason: 'Calibration is not in the editor yet.' },
  {
    test: /^(Sharpness|Sharpen|LuminanceSmoothing|LuminanceNoiseReduction|ColorNoiseReduction)/,
    reason: 'Sharpening and noise reduction are not in the editor yet.',
  },
  { test: /^(Texture|Clarity2012|Dehaze)$/, reason: 'Texture, clarity and dehaze are not in the editor yet.' },
  {
    test: /^(LensProfile|LensManual|AutoLateralCA|Defringe|Vignette(Amount|Midpoint))/,
    reason: 'Lens corrections are not in the editor yet.',
  },
  { test: /^(Perspective|Upright)/, reason: 'Transform is not in the editor yet.' },
  { test: /^(HasCrop|Crop)/, reason: 'Crop is not in the editor yet.' },
  { test: /^PostCropVignette/, reason: 'Post-crop vignetting is not in the editor yet.' },
  {
    test: /^(PaintBasedCorrections|GradientBasedCorrections|CircularGradientBasedCorrections|MaskGroupBasedCorrections)$/,
    reason: 'Masks are not in the editor yet.',
  },
  { test: /^(RetouchAreas|RetouchInfo|RedEyeInfo)$/, reason: 'Spot removal and red eye are not in the editor yet.' },
];

/**
 * Why each mapped slider is approximated when it moves. Each names what the engine does instead,
 * as engine/request/README.md describes the field. A slider whose contract entry comes to say it
 * renders as Lightroom's moves out of this table.
 */
export const APPROXIMATED: Record<string, string> = {
  Exposure2012:
    "Same value in stops; the engine's exposure is Fotufilm's, and the contract does not say it rolls off highlights as Lightroom's does.",
  Contrast2012:
    "Same slider (Lightroom's Contrast); the contract does not say the engine's tone scale matches Lightroom's.",
  Highlights2012:
    "Same slider value; the engine's highlights are Fotufilm's scene-referred shaping, not Lightroom's highlight recovery, so the result is close, not equal.",
  Shadows2012:
    "Same slider value; the engine's shadows are Fotufilm's scene-referred shaping, not Lightroom's, so the result is close, not equal.",
  Whites2012: "Same slider (Lightroom's Whites); the contract does not say the engine's response matches Lightroom's.",
  Blacks2012: "Same slider (Lightroom's Blacks); the contract does not say the engine's response matches Lightroom's.",
  Vibrance: "Same slider value; the engine's vibrance is Fotufilm's chroma change, not Lightroom's.",
  Saturation: "Same slider value, as a chroma multiplier; the contract does not say Lightroom's saturation is one.",
  GrainAmount:
    "Same slider (Lightroom's Grain Amount); the contract does not say the engine's grain matches Lightroom's.",
  GrainSize: "Same slider (Lightroom's Grain Size); the contract does not say the engine's grain matches Lightroom's.",
  GrainFrequency:
    "Lightroom's Roughness, onto the engine's Roughness; the contract does not say the engine's grain matches Lightroom's.",
};

/** Mapped sliders whose contract entry says they render as Lightroom's. None yet. */
export const EXACT_WHEN_MOVED = new Set<string>();

/** Plain sliders: Lightroom's value, clamped to the field's range, onto one field. */
const SLIDERS: { key: string; set: (parts: Parts, value: number) => void; min: number; max: number }[] = [
  { key: 'Exposure2012', set: (p, v) => (p.light.exposure = v), min: -5, max: 5 },
  { key: 'Contrast2012', set: (p, v) => (p.light.contrast = v), min: -100, max: 100 },
  { key: 'Highlights2012', set: (p, v) => (p.light.highlights = v), min: -100, max: 100 },
  { key: 'Shadows2012', set: (p, v) => (p.light.shadows = v), min: -100, max: 100 },
  { key: 'Whites2012', set: (p, v) => (p.light.whites = v), min: -100, max: 100 },
  { key: 'Blacks2012', set: (p, v) => (p.light.blacks = v), min: -100, max: 100 },
  { key: 'Vibrance', set: (p, v) => (p.colour.vibrance = v), min: -100, max: 100 },
  { key: 'Saturation', set: (p, v) => (p.colour.saturation = v), min: -100, max: 100 },
  { key: 'GrainAmount', set: (p, v) => (p.grain.amount = v), min: 0, max: 100 },
  { key: 'GrainSize', set: (p, v) => (p.grain.size = v), min: 0, max: 100 },
  { key: 'GrainFrequency', set: (p, v) => (p.grain.roughness = v), min: 0, max: 100 },
];

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** Lightroom's raw profiles that are looks over Adobe Standard, and its monochrome one. */
const ADOBE_LOOKS = /^Adobe (Vivid|Landscape|Portrait|Neutral|Monochrome)$/i;
const ADAPTIVE = /^Adobe Adaptive/i;
const ACR = /^ACR \d/i;
/** VSCO's film profiles, named "<film> - N", "<film> N" or "<film> 2N" (the N is for Nikon). */
const VSCO = /(\s-\s|\s)\d?N$/;
const TRI_X = /^TRI-?X/i;

type ProfileChoice = {
  name: CameraProfileName | null;
  flags: ImportFlag[];
  monochrome: boolean;
};

const profileFlag = (setting: string, kind: FlagKind, reason: string): ImportFlag => ({ setting, kind, reason });

/** Lightroom's camera profile, and the Adobe Color look, as the edit's camera profile part. */
const cameraProfile = (settings: CrsSettings, raw: boolean): ProfileChoice => {
  const profile = settings.values.CameraProfile?.trim();
  const look = settings.values['Look.Name']?.trim();
  const flags: ImportFlag[] = [];
  let monochrome = false;
  let name: CameraProfileName | null = null;

  const fallback = (setting: string, what: string) => {
    name = 'Adobe Standard';
    flags.push(
      profileFlag(
        setting,
        'approximated',
        `${what} is not available, so Adobe Standard is used with your sliders kept.`,
      ),
    );
  };

  if (profile === undefined || profile === '') {
    flags.push(
      raw
        ? profileFlag(
            'CameraProfile',
            'approximated',
            'The sidecar names no camera profile, so Camera default is used.',
          )
        : profileFlag(
            'CameraProfile',
            'exact',
            "No camera profile: the file's own colour, as Camera default reads it.",
          ),
    );
  } else if ((CAMERA_PROFILES as readonly string[]).includes(profile)) {
    name = profile as CameraProfileName;
    flags.push(profileFlag('CameraProfile', 'exact', `${profile}, rendered from Adobe's own profile.`));
  } else if (/^Embedded$/i.test(profile)) {
    flags.push(profileFlag('CameraProfile', 'exact', "Embedded: the file's own colour, as Camera default reads it."));
  } else if (ADAPTIVE.test(profile)) {
    fallback('CameraProfile', `"${profile}"`);
  } else if (ACR.test(profile)) {
    fallback('CameraProfile', `The old ${profile} profile`);
  } else if (/^Camera /i.test(profile)) {
    fallback('CameraProfile', `The camera-matching profile "${profile}"`);
  } else if (VSCO.test(profile) || TRI_X.test(profile)) {
    fallback('CameraProfile', `The VSCO profile "${profile}"`);
    if (TRI_X.test(profile)) {
      monochrome = true;
    }
  } else {
    fallback('CameraProfile', `The profile "${profile}"`);
  }

  if (look !== undefined && look !== '') {
    const amount = number(settings.values['Look.Amount']);
    const scaled = Number.isFinite(amount) && amount !== 1;
    if (/^Adobe Color$/i.test(look)) {
      name = 'Adobe Color';
      flags.push(
        scaled
          ? profileFlag(
              'Look',
              'approximated',
              `Adobe Color at ${Math.round(amount * 100)} %; it is rendered at full strength.`,
            )
          : profileFlag('Look', 'exact', "Adobe Color, rendered from Adobe's own profile."),
      );
    } else if (ADAPTIVE.test(look)) {
      fallback('Look', `"${look}"`);
    } else if (ADOBE_LOOKS.test(look)) {
      fallback('Look', `The ${look} profile`);
      if (/Monochrome/i.test(look)) {
        monochrome = true;
      }
    } else {
      flags.push(profileFlag('Look', 'dropped', `The creative profile "${look}" is not available.`));
    }
  }
  return { name, flags, monochrome };
};

/** Lightroom's white balance as the edit's, relative to the original's as-shot white. */
const whiteBalance = (settings: CrsSettings, { raw, asShotWhite }: ImportContext, parts: Parts): ImportFlag[] => {
  const mode = settings.values.WhiteBalance?.trim();
  const keys = ['WhiteBalance', 'Temperature', 'Tint', 'IncrementalTemperature', 'IncrementalTint'].filter(
    (key) => settings.values[key] !== undefined,
  );
  const all = (kind: FlagKind, reason: string) => keys.map((setting) => ({ setting, kind, reason }));

  if (mode === undefined || /^As Shot$/i.test(mode)) {
    parts.light.temperature = AS_SHOT.temperature;
    parts.light.tint = AS_SHOT.tint;
    return all('exact', 'As shot: the original keeps its own white balance.');
  }
  if (!raw) {
    return all('dropped', "Lightroom's white balance for a non-raw file is a relative offset with no conversion yet.");
  }
  const temperature = number(settings.values.Temperature);
  const tint = number(settings.values.Tint ?? '0');
  if (!Number.isFinite(temperature) || !Number.isFinite(tint)) {
    return all('dropped', `White balance "${mode}" records no Temperature and Tint to convert.`);
  }
  if (!asShotWhite) {
    return all(
      'dropped',
      "The original's as-shot white is not known, so the white balance cannot be converted; it is left as shot.",
    );
  }
  const relative = relativeWhiteBalance(asShotWhite, { temperature, tint });
  const kelvin = relative.temperature > 0 && Number.isFinite(relative.temperature) ? relative.temperature : 12_000;
  parts.light.temperature = Math.round(clamp(kelvin, 2500, 12_000));
  parts.light.tint = Math.round(clamp(relative.tint, -100, 100));
  const clamped = parts.light.temperature !== Math.round(kelvin) || parts.light.tint !== Math.round(relative.tint);
  return all(
    'approximated',
    `${mode} white balance (${temperature} K, tint ${tint}) converted from the original's as-shot white` +
      (clamped ? ', and limited to the editor’s range' : '') +
      '; the engine balances in its own RGB, not with Lightroom’s camera matrices.',
  );
};

/** The settings in a `crs:` block, each once: a struct's fields ("Look.Name") count as the struct. */
const settingKeys = (settings: CrsSettings) => [
  ...new Set([...Object.keys(settings.values), ...Object.keys(settings.lists)].map((key) => key.split('.')[0])),
];

/** A Lightroom edit as the edit's parts, with a flag for every setting. Pure and deterministic. */
export const importLightroom = (settings: CrsSettings, context: ImportContext): LightroomImport => {
  const parts = defaultParts();
  const flags = new Map<string, ImportFlag>();
  const flag = (setting: string, kind: FlagKind, reason: string) => {
    if (!flags.has(setting)) {
      flags.set(setting, { setting, kind, reason });
    }
  };

  const process = number(settings.values.ProcessVersion);
  const modern = Number.isFinite(process) && process >= PROCESS_2012;
  if (settings.values.ProcessVersion !== undefined) {
    flag(
      'ProcessVersion',
      modern ? 'exact' : 'approximated',
      modern
        ? `Lightroom process ${settings.values.ProcessVersion}, whose sliders these are.`
        : `Lightroom process ${settings.values.ProcessVersion} is older than Process 2012; only Process 2012 sliders are read.`,
    );
  }

  for (const item of whiteBalance(settings, context, parts)) {
    flag(item.setting, item.kind, item.reason);
  }

  const profile = cameraProfile(settings, context.raw);
  parts.cameraProfile.name = profile.name;
  for (const item of profile.flags) {
    flag(item.setting, item.kind, item.reason);
  }

  const treatment = settings.values.Treatment?.trim();
  const grayscale = /^true$/i.test(settings.values.ConvertToGrayscale ?? '');
  const monochrome = profile.monochrome || /^Black & White$/i.test(treatment ?? '') || grayscale;

  for (const slider of SLIDERS) {
    const text = settings.values[slider.key];
    if (text === undefined) {
      continue;
    }
    const value = number(text);
    if (!Number.isFinite(value)) {
      flag(slider.key, 'dropped', `"${text}" is not a number.`);
      continue;
    }
    if (monochrome && (slider.key === 'Vibrance' || slider.key === 'Saturation')) {
      flag(slider.key, 'exact', 'Lightroom ignores it in black and white, and so does this edit.');
      continue;
    }
    const mapped = clamp(value, slider.min, slider.max);
    slider.set(parts, mapped);
    const identity = isDefault(slider.key, settings);
    const grainOff = slider.key.startsWith('Grain') && slider.key !== 'GrainAmount' && parts.grain.amount === 0;
    if (identity || grainOff || EXACT_WHEN_MOVED.has(slider.key)) {
      flag(
        slider.key,
        'exact',
        identity ? 'At its default, which has no effect.' : 'Grain is off, so it has no effect.',
      );
    } else if (mapped === value) {
      flag(slider.key, 'approximated', APPROXIMATED[slider.key]);
    } else {
      flag(slider.key, 'approximated', `${APPROXIMATED[slider.key]} Limited from ${value} to ${mapped}.`);
    }
  }

  if (monochrome) {
    parts.colour.vibrance = 0;
    parts.colour.saturation = -100;
    const why =
      "Black and white is shown as Saturation −100; Lightroom's black-and-white mix is not in the editor yet.";
    for (const key of ['Treatment', 'ConvertToGrayscale']) {
      if (settings.values[key] !== undefined) {
        flag(key, 'approximated', why);
      }
    }
    if (profile.monochrome) {
      flag('CameraProfile', 'approximated', why);
    }
  } else {
    for (const key of ['Treatment', 'ConvertToGrayscale']) {
      if (settings.values[key] !== undefined) {
        flag(key, 'exact', 'Colour.');
      }
    }
  }

  if (settings.values.GrainSeed !== undefined) {
    flag(
      'GrainSeed',
      parts.grain.amount > 0 ? 'approximated' : 'exact',
      parts.grain.amount > 0
        ? "Lightroom's grain pattern; the engine draws its own from the edit."
        : 'Grain is off, so its pattern has no effect.',
    );
  }

  for (const key of settingKeys(settings)) {
    if (flags.has(key)) {
      continue;
    }
    if (BOOKKEEPING.has(key)) {
      flag(key, 'exact', "Lightroom's own record, not part of the look.");
      continue;
    }
    if (LEGACY.has(key)) {
      if (modern || isDefault(key, settings)) {
        flag(key, 'exact', 'A Process 2010 setting, unused by this edit’s process.');
      } else {
        flag(key, 'dropped', 'A Process 2010 setting with no counterpart here.');
      }
      continue;
    }
    if (isDefault(key, settings)) {
      flag(key, 'exact', 'At its default, which has no effect.');
      continue;
    }
    if (/^Upright/.test(key) && isDefault('PerspectiveUpright', settings)) {
      flag(key, 'exact', 'Upright is off, so its record has no effect.');
      continue;
    }
    const known = NOT_YET.find(({ test }) => test.test(key));
    flag(key, 'dropped', known?.reason ?? 'A Lightroom setting this editor does not know.');
  }

  const order = settingKeys(settings);
  return {
    parts,
    flags: [...flags.values()].sort((a, b) => order.indexOf(a.setting) - order.indexOf(b.setting)),
    digest: crsDigest(settings),
  };
};

/** The flags a person needs to see, in the status popover's order: approximated first, then dropped. */
export const flagsToShow = (flags: ImportFlag[]) => [
  ...flags.filter((flag) => flag.kind === 'approximated'),
  ...flags.filter((flag) => flag.kind === 'dropped'),
];

/** An import as an edit, ready to save: it records the digest it was imported from. */
export const lightroomEdit = (
  imported: LightroomImport,
  { id, name, processVersion }: { id: string; name: string; processVersion: number },
): Edit => ({
  id,
  name,
  formatVersion: FORMAT_VERSION,
  processVersion,
  importedFrom: imported.digest,
  parts: imported.parts,
});
