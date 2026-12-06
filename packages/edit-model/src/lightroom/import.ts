// A Lightroom edit as one of ours (ADR 0003). Every setting in the `crs:` block is accounted for:
// exact, approximated or dropped, each with a reason. Nothing is skipped silently. Reasons are codes
// with their values; the editor words them for the person reading (web i18n), so the server and
// the browser share one import and no wording.
//
// Exact or approximated is decided from what engine/request/README.md says each field does. A
// value whose effect the contract defines as none (exposure 0, white balance as shot, grain 0) is
// exact: no engine can render it differently. Any other value of a mapped slider is approximated,
// until the contract states that the field renders as Lightroom's does; then its key moves to
// EXACT_WHEN_MOVED. Later tickets add their own controls here.
import {
  CAMERA_PROFILES,
  defaultParts,
  FORMAT_VERSION,
  PART_SCHEMAS,
  type CameraProfileName,
  type Edit,
  type Parts,
} from '../edit.js';
import type { OriginalLens } from '../lens.js';
import type { MaskLimit } from '../mask-limits.js';
import type { PhotoSize } from '../masks.js';
import { lightroomTurns } from '../orientation.js';
import { importCrop } from './crop.js';
import type { CrsSettings } from './crs.js';
import {
  applyLightroomDefaults,
  DEVELOP_SLIDERS,
  importDevelop,
  type DevelopControl,
  type DevelopSlider,
} from './develop-import.js';
import { crsDigest } from './digest.js';
import { importLens } from './lens.js';
import { importMasks, type RangeKind } from './masks-import.js';
import { AS_SHOT, relativeWhiteBalance, TINT_TO_EDIT, type Chromaticity } from './white-balance.js';

export type FlagKind = 'exact' | 'approximated' | 'dropped';

/** What the editor has no control for yet, by what it is. */
export type MissingFeature = 'lens' | 'transform' | 'retouch';

/** Why a setting is flagged as it is, with the values a sentence about it needs. */
export type ImportReason =
  | { code: 'default' }
  | { code: 'bookkeeping' }
  | { code: 'not-a-number'; value: string }
  | { code: 'as-shot' }
  | { code: 'white-balance-converted'; temperature: number; tint: number }
  /**
   * Converted, but beyond what the engine can show (its tint reaches Lightroom's ±30 only, its
   * temperature 2500–12000 K relative): cut to the nearest it can. `tintCut` is how far, in
   * Lightroom's tint steps; `kelvinFrom` and `kelvinTo` the relative temperature wanted and used.
   */
  | {
      code: 'white-balance-limited';
      temperature: number;
      tint: number;
      tintCut: number | null;
      kelvinFrom: number | null;
      kelvinTo: number | null;
    }
  /** A slider at a value the contract says renders as Lightroom's (Saturation −100: grey). */
  | { code: 'exact-value'; setting: string }
  | { code: 'white-balance-no-as-shot' }
  | { code: 'white-balance-relative' }
  | { code: 'white-balance-unrecorded'; mode: string }
  /** A mapped slider moved: `setting` names which, so the editor can say how ours differs. */
  | { code: 'slider'; setting: string; limitedTo: number | null }
  /** A setting of one of the later develop controls, moved: `control` says which, for the wording. */
  | { code: 'develop'; control: DevelopControl; limitedTo: number | null }
  /** Moved, but it only shapes a setting that is off (`needs`), so it does nothing. */
  | { code: 'unused'; needs: string }
  /** The black-and-white mix of a photo in colour: Lightroom keeps it and does not apply it. */
  | { code: 'unused-in-colour' }
  /** A point curve the engine cannot take: too many points, or not rising. */
  | { code: 'curve-unreadable'; points: number }
  | { code: 'grain-off' }
  | { code: 'grain-pattern' }
  | { code: 'ignored-in-black-and-white' }
  | { code: 'black-and-white' }
  | { code: 'colour' }
  | { code: 'profile-adobe'; profile: CameraProfileName }
  | { code: 'profile-embedded' }
  | { code: 'profile-none'; raw: boolean }
  | { code: 'profile-vsco'; profile: string }
  | { code: 'profile-acr'; profile: string }
  | { code: 'profile-camera-matching'; profile: string }
  | { code: 'profile-adaptive'; profile: string }
  | { code: 'profile-other'; profile: string }
  | { code: 'look-adobe-color'; amount: number | null }
  | { code: 'look-adobe'; look: string }
  | { code: 'look-creative'; look: string }
  | { code: 'process-2012'; version: string }
  | { code: 'process-old'; version: string }
  | { code: 'legacy-unused' }
  | { code: 'legacy-dropped' }
  | { code: 'upright-off' }
  /** A lens setting carried over as Lightroom recorded it. */
  | { code: 'lens-as-recorded' }
  /** A lens setting recorded but without effect: its profile is off, or its amount is 0. */
  | { code: 'lens-unused' }
  /** The recorded Adobe lens profile is not in the profiles folder: the automatic choice corrects instead. */
  | {
      code: 'lens-profile-unavailable';
      profile: string;
      used: 'built-in' | 'adobe' | 'lensfun' | 'none';
      usedName: string | null;
    }
  /** Lateral chromatic aberration removal and defringe, which the engine does not have. */
  | { code: 'lens-unsupported' }
  /** A crop setting copied across (`limitedTo` when beyond the part's range), or ignored as the crop is off. */
  | { code: 'crop'; limitedTo: number | null }
  | { code: 'crop-off' }
  | { code: 'crop-empty' }
  | { code: 'not-yet'; feature: MissingFeature }
  /** A container of local corrections imported as `count` masks, whose adjustments approximate Lightroom's. */
  | { code: 'masks'; count: number }
  /** A range component (colour, luminance, depth) left out of a mask, which then selects more. */
  | { code: 'mask-range'; mask: string; range: RangeKind }
  /** A mask with an AI selection: imported empty, with its sliders kept. */
  | { code: 'mask-ai'; mask: string }
  | { code: 'mask-shape'; mask: string; shape: string }
  /** Local sliders of a mask the editor has no control for. */
  | { code: 'mask-settings'; mask: string; settings: string[] }
  /** Local sliders kept in the mask that the engine takes and does not render yet (moiré, defringe). */
  | { code: 'mask-unrendered'; mask: string; settings: string[] }
  /** The masks hold more than the engine takes of something: kept whole, rendered thinned. */
  | { code: 'mask-limits'; limit: MaskLimit }
  | { code: 'mask-amount'; mask: string; amount: number; limitedTo: number }
  /** A turned radial gradient placed without the photo's shape. */
  | { code: 'mask-photo-size'; mask: string }
  | { code: 'unknown' };

/** What became of one Lightroom setting. `setting` is its `crs:` name (a struct's, for Look). */
export type ImportFlag = { setting: string; kind: FlagKind; reason: ImportReason };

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
  /** What immich-render says of the original's lens (`GET /original`); null or absent when unknown. */
  lens?: OriginalLens | null;
  /**
   * The engine's photograph's size, as its decode turned it and before any turn of the crop's, for a
   * mask's turned radial gradient; only its shape matters.
   */
  photo?: PhotoSize | null;
  /**
   * The EXIF orientation (1–8) the engine's decode applied to make its photograph, from the engine
   * (`GET /original`, the bundle's image information). Never Immich's stored orientation, which a
   * sidecar's `tiff:Orientation` overrides. Null or absent when unknown: Lightroom's own is then
   * taken as the camera's, so no turn is added.
   */
  cameraOrientation?: number | null;
};

/** Whether a sidecar's or file's `crs:` is a Lightroom edit at all. */
export const isLightroomEdit = (settings: CrsSettings | null): settings is CrsSettings =>
  settings !== null &&
  /^true$/i.test(settings.values.HasSettings ?? '') &&
  !/^true$/i.test(settings.values.AlreadyApplied ?? '');

/** Whether converting this edit's white balance needs the original's as-shot white. */
export const needsAsShotWhite = (settings: CrsSettings, { raw }: Pick<ImportContext, 'raw'>) => {
  const mode = settings.values.WhiteBalance?.trim();
  return raw && mode !== undefined && !/^As Shot$/i.test(mode) && settings.values.Temperature !== undefined;
};

const number = (text: string | undefined) => (text === undefined ? Number.NaN : Number(text.trim().replace(/^\+/, '')));

/** Process 2012, the first whose sliders (`Exposure2012`, …) these are, is version 6.7. */
const PROCESS_2012 = 6.7;

/**
 * Lightroom defaults that are not 0, so an untouched value is not counted as a lost setting. A
 * setting mapped by develop-import.ts is judged by its own field's resting value, not from here.
 */
const LIGHTROOM_DEFAULTS: Record<string, number> = {
  VignetteMidpoint: 50,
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
const NOT_YET: { test: RegExp; feature: MissingFeature }[] = [
  { test: /^(LensProfile|LensManual|AutoLateralCA|Defringe|Vignette(Amount|Midpoint))/, feature: 'lens' },
  { test: /^(Perspective|Upright)/, feature: 'transform' },
  { test: /^(RetouchAreas|RetouchInfo|RedEyeInfo)$/, feature: 'retouch' },
];

/** Mapped sliders whose contract entry says they render as Lightroom's. None yet. */
export const EXACT_WHEN_MOVED = new Set<string>();

type Slider = Pick<DevelopSlider, 'key' | 'set' | 'min' | 'max'> & Partial<DevelopSlider>;

/** Plain sliders: Lightroom's value, clamped to the field's range, onto one field. */
export const SLIDERS: Slider[] = [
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
  ...DEVELOP_SLIDERS,
];

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** Lightroom's raw profiles that are looks over Adobe Standard, and its monochrome one. */
const ADOBE_LOOKS = /^Adobe (Vivid|Landscape|Portrait|Neutral|Monochrome)$/i;
const ADAPTIVE = /^Adobe Adaptive/i;
const ACR = /^ACR \d/i;
/** VSCO's film profiles, named "<film> - N", "<film> N" or "<film> 2N" (the N is for Nikon). */
const VSCO = /(\s-\s|\s)\d?N$/;
const TRI_X = /^TRI-?X/i;

type ProfileChoice = { name: CameraProfileName | null; flags: ImportFlag[]; monochrome: boolean };

/** Lightroom's camera profile, and the Adobe Color look, as the edit's camera profile part. */
const cameraProfile = (settings: CrsSettings, raw: boolean): ProfileChoice => {
  const profile = settings.values.CameraProfile?.trim();
  const look = settings.values['Look.Name']?.trim();
  const flags: ImportFlag[] = [];
  let monochrome = false;
  let name: CameraProfileName | null = null;

  const fallback = (setting: string, reason: ImportReason) => {
    name = 'Adobe Standard';
    flags.push({ setting, kind: 'approximated', reason });
  };

  if (profile === undefined || profile === '') {
    flags.push({
      setting: 'CameraProfile',
      kind: raw ? 'approximated' : 'exact',
      reason: { code: 'profile-none', raw },
    });
  } else if ((CAMERA_PROFILES as readonly string[]).includes(profile)) {
    name = profile as CameraProfileName;
    // Adobe's colour, but not Adobe's tone curve (engine/request/README.md, "The camera profile").
    flags.push({ setting: 'CameraProfile', kind: 'approximated', reason: { code: 'profile-adobe', profile: name } });
  } else if (/^Embedded$/i.test(profile)) {
    flags.push({ setting: 'CameraProfile', kind: 'exact', reason: { code: 'profile-embedded' } });
  } else if (ADAPTIVE.test(profile)) {
    fallback('CameraProfile', { code: 'profile-adaptive', profile });
  } else if (ACR.test(profile)) {
    fallback('CameraProfile', { code: 'profile-acr', profile });
  } else if (/^Camera /i.test(profile)) {
    fallback('CameraProfile', { code: 'profile-camera-matching', profile });
  } else if (VSCO.test(profile) || TRI_X.test(profile)) {
    fallback('CameraProfile', { code: 'profile-vsco', profile });
    monochrome = TRI_X.test(profile);
  } else {
    fallback('CameraProfile', { code: 'profile-other', profile });
  }

  if (look !== undefined && look !== '') {
    const amount = number(settings.values['Look.Amount']);
    const scaled = Number.isFinite(amount) && amount !== 1;
    if (/^Adobe Color$/i.test(look)) {
      name = 'Adobe Color';
      flags.push({
        setting: 'Look',
        kind: 'approximated',
        reason: { code: 'look-adobe-color', amount: scaled ? Math.round(amount * 100) : null },
      });
    } else if (ADAPTIVE.test(look)) {
      fallback('Look', { code: 'profile-adaptive', profile: look });
    } else if (ADOBE_LOOKS.test(look)) {
      fallback('Look', { code: 'look-adobe', look });
      monochrome ||= /Monochrome/i.test(look);
    } else {
      flags.push({ setting: 'Look', kind: 'dropped', reason: { code: 'look-creative', look } });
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
  const all = (kind: FlagKind, reason: ImportReason) => keys.map((setting) => ({ setting, kind, reason }));

  if (mode === undefined || /^As Shot$/i.test(mode)) {
    parts.light.temperature = AS_SHOT.temperature;
    parts.light.tint = AS_SHOT.tint;
    return all('exact', { code: 'as-shot' });
  }
  if (!raw) {
    return all('dropped', { code: 'white-balance-relative' });
  }
  const temperature = number(settings.values.Temperature);
  const tint = number(settings.values.Tint ?? '0');
  if (!Number.isFinite(temperature) || !Number.isFinite(tint)) {
    return all('dropped', { code: 'white-balance-unrecorded', mode });
  }
  if (!asShotWhite) {
    return all('dropped', { code: 'white-balance-no-as-shot' });
  }
  const relative = relativeWhiteBalance(asShotWhite, { temperature, tint });
  const kelvin = relative.temperature > 0 && Number.isFinite(relative.temperature) ? relative.temperature : 12_000;
  // On the slider's step, so the control shows what is saved; as shot stays exactly as shot.
  const { step } = PART_SCHEMAS.light.temperature;
  const bounded = clamp(kelvin, 2500, 12_000);
  parts.light.temperature =
    Math.abs(bounded - AS_SHOT.temperature) < step / 2 ? AS_SHOT.temperature : Math.round(bounded / step) * step;
  parts.light.tint = Math.round(clamp(relative.tint, -100, 100));
  const tintBeyond = Math.abs(relative.tint) - 100;
  const kelvinCut = bounded !== kelvin;
  if (tintBeyond > 0 || kelvinCut) {
    return all('approximated', {
      code: 'white-balance-limited',
      temperature,
      tint,
      tintCut: tintBeyond > 0 ? Math.round(tintBeyond / TINT_TO_EDIT) : null,
      kelvinFrom: kelvinCut ? Math.round(kelvin) : null,
      kelvinTo: kelvinCut ? parts.light.temperature : null,
    });
  }
  return all('approximated', { code: 'white-balance-converted', temperature, tint });
};

/** The settings in a `crs:` block, each once: a struct's fields ("Look.Name") count as the struct. */
const settingKeys = (settings: CrsSettings) => [
  ...new Set([...Object.keys(settings.values), ...Object.keys(settings.lists)].map((key) => key.split('.')[0])),
];

/** A Lightroom edit as the edit's parts, with a flag for every setting. Pure and deterministic. */
export const importLightroom = (settings: CrsSettings, context: ImportContext): LightroomImport => {
  const parts = defaultParts();
  applyLightroomDefaults(parts, settings, context);
  const flags = new Map<string, ImportFlag>();
  const flag = (setting: string, kind: FlagKind, reason: ImportReason) => {
    if (!flags.has(setting)) {
      flags.set(setting, { setting, kind, reason });
    }
  };

  const process = number(settings.values.ProcessVersion);
  const modern = Number.isFinite(process) && process >= PROCESS_2012;
  const processText = settings.values.ProcessVersion;
  if (processText !== undefined) {
    flag(
      'ProcessVersion',
      modern ? 'exact' : 'approximated',
      modern ? { code: 'process-2012', version: processText } : { code: 'process-old', version: processText },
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

  for (const item of importCrop(settings, parts, context.cameraOrientation ?? null)) {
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
      flag(slider.key, 'dropped', { code: 'not-a-number', value: text });
      continue;
    }
    if (monochrome && (slider.key === 'Vibrance' || slider.key === 'Saturation')) {
      flag(slider.key, 'exact', { code: 'ignored-in-black-and-white' });
      continue;
    }
    const mapped = clamp(value, slider.min, slider.max);
    slider.set(parts, mapped);
    const grainOff = slider.key.startsWith('Grain') && slider.key !== 'GrainAmount' && parts.grain.amount === 0;
    // Our own resting value decides where it is not Lightroom's default (sharpening: 0, not 40).
    const atRest = slider.rest === undefined ? isDefault(slider.key, settings) : mapped === slider.rest;
    const unused = atRest ? null : (slider.unused?.(parts, { monochrome }) ?? null);
    if (atRest) {
      flag(slider.key, 'exact', { code: 'default' });
    } else if (grainOff) {
      flag(slider.key, 'exact', { code: 'grain-off' });
    } else if (unused) {
      flag(slider.key, 'exact', unused);
    } else if (slider.control) {
      flag(slider.key, 'approximated', {
        code: 'develop',
        control: slider.control,
        limitedTo: mapped === value ? null : mapped,
      });
    } else if (slider.key === 'Saturation' && value === -100) {
      // The contract: a chroma multiplier, exact at −100 (grey) as at 0.
      flag(slider.key, 'exact', { code: 'exact-value', setting: slider.key });
    } else if (EXACT_WHEN_MOVED.has(slider.key) && mapped === value) {
      flag(slider.key, 'exact', { code: 'slider', setting: slider.key, limitedTo: null });
    } else {
      flag(slider.key, 'approximated', {
        code: 'slider',
        setting: slider.key,
        limitedTo: mapped === value ? null : mapped,
      });
    }
  }

  importDevelop(settings, parts, flag);

  if (monochrome) {
    // Lightroom's Treatment: its mix came across with the sliders, and it ignores Vibrance and Saturation.
    parts.colour.blackAndWhite = true;
    for (const key of ['Treatment', 'ConvertToGrayscale']) {
      if (settings.values[key] !== undefined) {
        flag(key, 'approximated', { code: 'black-and-white' });
      }
    }
    if (profile.monochrome && !grayscale && treatment === undefined) {
      flags.set('CameraProfile', { ...flags.get('CameraProfile')!, kind: 'approximated' });
    }
  } else {
    for (const key of ['Treatment', 'ConvertToGrayscale']) {
      if (settings.values[key] !== undefined) {
        flag(key, 'exact', { code: 'colour' });
      }
    }
  }

  for (const item of importLens(settings, context.lens, parts)) {
    flag(item.setting, item.kind, item.reason);
  }

  // Masks sit in the photograph as Lightroom shows it, which is the crop's turned photograph.
  const { shown, added } = lightroomTurns(settings.orientation, context.cameraOrientation ?? null);
  const { photo } = context;
  const local = importMasks(settings, {
    photo: photo && added.turns % 2 === 1 ? { width: photo.height, height: photo.width } : photo,
    turns: shown,
  });
  parts.masks = local.masks;
  for (const item of local.flags) {
    flag(item.setting, item.kind, item.reason);
  }

  if (settings.values.GrainSeed !== undefined) {
    const on = parts.grain.amount > 0;
    flag('GrainSeed', on ? 'approximated' : 'exact', { code: on ? 'grain-pattern' : 'grain-off' });
  }

  for (const key of settingKeys(settings)) {
    if (flags.has(key)) {
      continue;
    }
    if (BOOKKEEPING.has(key)) {
      flag(key, 'exact', { code: 'bookkeeping' });
    } else if (LEGACY.has(key)) {
      const unused = modern || isDefault(key, settings);
      flag(key, unused ? 'exact' : 'dropped', { code: unused ? 'legacy-unused' : 'legacy-dropped' });
    } else if (isDefault(key, settings)) {
      flag(key, 'exact', { code: 'default' });
    } else if (/^Upright/.test(key) && isDefault('PerspectiveUpright', settings)) {
      flag(key, 'exact', { code: 'upright-off' });
    } else {
      const known = NOT_YET.find(({ test }) => test.test(key));
      flag(key, 'dropped', known ? { code: 'not-yet', feature: known.feature } : { code: 'unknown' });
    }
  }

  const order = settingKeys(settings);
  // A mask's own flags (`Container[n]…`) follow their container's.
  const position = (setting: string) => order.indexOf(setting.replace(/\[.*$/, ''));
  return {
    parts,
    flags: [...flags.values()].sort((a, b) => position(a.setting) - position(b.setting)),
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
