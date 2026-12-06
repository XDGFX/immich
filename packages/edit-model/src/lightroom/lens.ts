// Lightroom's lens corrections as the edit's lens part, as recorded: the profile Lightroom names
// is pinned whatever lens the photograph was taken with, a profile switched off stays off, and
// Lightroom's three scales and manual amounts copy across. Only a profile the profiles folder
// lacks is replaced, by the automatic choice, and flagged.
import type { Parts } from '../edit.js';
import { lensToRender, withLensProfile, type AdobeLensProfile, type OriginalLens } from '../lens.js';
import type { CrsSettings } from './crs.js';
import type { FlagKind, ImportFlag, ImportReason } from './import.js';

const number = (text: string | undefined) => (text === undefined ? Number.NaN : Number(text.trim().replace(/^\+/, '')));
const text = (value: string | undefined) => (value === undefined || value.trim() === '' ? null : value.trim());
const isOn = (value: string | undefined) => /^(1|true)$/i.test(value?.trim() ?? '');
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

const SCALES = [
  ['LensProfileDistortionScale', 'distortionScale'],
  ['LensProfileVignettingScale', 'vignettingScale'],
  ['LensProfileChromaticAberrationScale', 'chromaticAberrationScale'],
] as const;

/** What version 4 of the engine request has no field for: flagged dropped when set. */
const UNSUPPORTED = ['AutoLateralCA', 'Defringe', 'ChromaticAberrationR', 'ChromaticAberrationB'];
const DEFRINGE = [
  { amount: 'DefringePurpleAmount', hues: { DefringePurpleHueLo: 30, DefringePurpleHueHi: 70 } },
  { amount: 'DefringeGreenAmount', hues: { DefringeGreenHueLo: 40, DefringeGreenHueHi: 60 } },
];

/**
 * Sets `parts.lens` from a Lightroom edit and returns a flag for each lens setting it has.
 * `original` is what immich-render says of the original's lens; while that is unknown the profile
 * is kept as recorded and built-in correction is left off, and the import is made again once it is.
 */
export const importLens = (
  { values }: CrsSettings,
  original: OriginalLens | null | undefined,
  parts: Parts,
): ImportFlag[] => {
  const flags: ImportFlag[] = [];
  const flag = (setting: string, kind: FlagKind, reason: ImportReason) => {
    if (values[setting] !== undefined) {
      flags.push({ setting, kind, reason });
    }
  };

  const enabled = isOn(values.LensProfileEnable);
  const file = text(values.LensProfileFilename);
  const digest = text(values.LensProfileDigest);
  const recorded: AdobeLensProfile | null =
    file === null && digest === null
      ? null
      : { source: 'adobe', name: text(values.LensProfileName), file, digest, maker: null, model: null };

  const asRecorded = withLensProfile(
    { ...parts.lens, enabled, builtIn: (original?.builtIn.kind ?? null) !== null },
    recorded,
  );
  const { lens, fallback } = lensToRender(asRecorded, original ?? null);

  flag('LensProfileEnable', 'exact', { code: 'lens-as-recorded' });
  flag('LensProfileSetup', 'exact', { code: 'bookkeeping' });
  flag('LensProfileIsEmbedded', 'exact', { code: 'bookkeeping' });
  const named = ['LensProfileName', 'LensProfileFilename', 'LensProfileDigest'].filter(
    (key) => values[key] !== undefined,
  );
  for (const [index, key] of named.entries()) {
    if (fallback && index === 0) {
      flag(key, 'approximated', { code: 'lens-profile-unavailable', ...fallback });
    } else {
      flag(key, 'exact', { code: fallback ? 'bookkeeping' : 'lens-as-recorded' });
    }
  }

  // Lightroom scales only a profile in use; ours also scale built-in correction, so without a
  // profile in use over built-in data the scales are left alone.
  const scalesCopy = (enabled && recorded !== null) || !lens.builtIn;
  for (const [key, field] of SCALES) {
    const value = number(values[key]);
    if (values[key] === undefined) {
      continue;
    }
    if (!Number.isFinite(value)) {
      flag(key, 'dropped', { code: 'not-a-number', value: values[key] });
    } else if (value === 100) {
      flag(key, 'exact', { code: 'default' });
    } else if (scalesCopy) {
      const mapped = clamp(value, 0, 200);
      lens[field] = mapped;
      if (fallback || mapped !== value) {
        flag(key, 'approximated', { code: 'slider', setting: key, limitedTo: mapped === value ? null : mapped });
      } else {
        flag(key, 'exact', { code: enabled && recorded ? 'lens-as-recorded' : 'lens-unused' });
      }
    } else {
      flag(key, 'exact', { code: 'lens-unused' });
    }
  }

  /** Whether a setting is a number other than `base`: one at its default is left to the importer's own rule. */
  const moved = (key: string, base: number) => Number.isFinite(number(values[key])) && number(values[key]) !== base;
  const slider = (key: string, set: (value: number) => void, min: number, max: number, unused = false) => {
    const value = number(values[key]);
    const mapped = clamp(value, min, max);
    set(mapped);
    if (unused) {
      flag(key, 'exact', { code: 'lens-unused' });
    } else {
      flag(key, 'approximated', { code: 'slider', setting: key, limitedTo: mapped === value ? null : mapped });
    }
  };
  if (moved('LensManualDistortionAmount', 0)) {
    slider('LensManualDistortionAmount', (value) => (lens.manualDistortion = value), -100, 100);
  }
  if (moved('VignetteAmount', 0)) {
    slider('VignetteAmount', (value) => (lens.vignetteAmount = value), -100, 100);
  }
  if (moved('VignetteMidpoint', 50)) {
    slider('VignetteMidpoint', (value) => (lens.vignetteMidpoint = value), 0, 100, lens.vignetteAmount === 0);
  }

  for (const key of UNSUPPORTED) {
    if (isOn(values[key]) || moved(key, 0)) {
      flag(key, 'dropped', { code: 'lens-unsupported' });
    }
  }
  for (const { amount, hues } of DEFRINGE) {
    const on = moved(amount, 0);
    if (on) {
      flag(amount, 'dropped', { code: 'lens-unsupported' });
    }
    for (const [key, base] of Object.entries(hues)) {
      if (moved(key, base)) {
        flag(key, on ? 'dropped' : 'exact', { code: on ? 'lens-unsupported' : 'lens-unused' });
      }
    }
  }

  parts.lens = lens;
  return flags;
};

/** Whether importing this edit's lens settings needs to know which profiles the original can have. */
export const needsOriginalLens = ({ values }: CrsSettings) =>
  text(values.LensProfileFilename) !== null || text(values.LensProfileDigest) !== null;
