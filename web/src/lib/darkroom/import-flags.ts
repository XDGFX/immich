// Immich fork: the Lightroom import's flags as the status popover lists them. The edit model gives
// each setting a reason code; this words it for the person reading, and gathers the settings the
// editor has no control for yet into one line per feature. Exact flags are never shown.
import { selectKey } from '#lib/utils/i18n.ts';
import {
  flagsToShow,
  type DevelopControl,
  type FlagKind,
  type ImportFlag,
  type ImportReason,
  type MissingFeature,
} from '@immich/edit-model';
import type { Translations } from 'svelte-i18n';

export type FlagRow = {
  kind: Exclude<FlagKind, 'exact'>;
  /** The `crs:` settings the row is about. */
  settings: string[];
  /** A reason code, so a test can tell one fallback from another without reading copy. */
  code: ImportReason['code'];
  key: Translations;
  values: Record<string, string | number>;
  /** A second sentence, when Lightroom's value had to be limited to the editor's range. */
  note?: Sentence;
  /** A third, when two things were limited. */
  also?: Sentence;
};

type Sentence = { key: Translations; values: Record<string, string | number> };
type Wording = Pick<FlagRow, 'key' | 'values' | 'note' | 'also'>;

const SLIDERS: Record<string, Translations> = {
  Exposure2012: 'darkroom_import_slider_exposure',
  Contrast2012: 'darkroom_import_slider_contrast',
  Highlights2012: 'darkroom_import_slider_highlights',
  Shadows2012: 'darkroom_import_slider_shadows',
  Whites2012: 'darkroom_import_slider_whites',
  Blacks2012: 'darkroom_import_slider_blacks',
  Vibrance: 'darkroom_import_slider_vibrance',
  Saturation: 'darkroom_import_slider_saturation',
  GrainAmount: 'darkroom_import_slider_grain_amount',
  GrainSize: 'darkroom_import_slider_grain_size',
  GrainFrequency: 'darkroom_import_slider_grain_roughness',
  LensProfileDistortionScale: 'darkroom_import_slider_lens_scale',
  LensProfileVignettingScale: 'darkroom_import_slider_lens_scale',
  LensProfileChromaticAberrationScale: 'darkroom_import_slider_lens_scale',
  LensManualDistortionAmount: 'darkroom_import_slider_lens_distortion',
  VignetteAmount: 'darkroom_import_slider_lens_vignette',
  VignetteMidpoint: 'darkroom_import_slider_lens_vignette',
};

const MISSING: Record<MissingFeature, Translations> = {
  lens: 'darkroom_import_missing_lens',
  transform: 'darkroom_import_missing_transform',
  retouch: 'darkroom_import_missing_retouch',
};

/**
How each later develop control differs from Lightroom's, from the engine contract's list
(engine/request/README.md, "Lightroom's sliders"). One line per control, however many settings.
*/
const DEVELOP: Record<DevelopControl, Translations> = {
  texture: 'darkroom_import_develop_texture',
  clarity: 'darkroom_import_develop_clarity',
  dehaze: 'darkroom_import_develop_dehaze',
  'parametric-curve': 'darkroom_import_develop_parametric_curve',
  'point-curve': 'darkroom_import_develop_point_curve',
  hsl: 'darkroom_import_develop_hsl',
  'black-and-white-mix': 'darkroom_import_develop_black_and_white_mix',
  'split-toning': 'darkroom_import_develop_split_toning',
  'colour-grading': 'darkroom_import_develop_colour_grading',
  calibration: 'darkroom_import_develop_calibration',
  vignette: 'darkroom_import_develop_vignette',
  sharpening: 'darkroom_import_develop_sharpening',
  'noise-reduction': 'darkroom_import_develop_noise_reduction',
};

/** The sentence for one flag: its i18n key and values. */
const wording = ({ setting, reason }: ImportFlag): Wording => {
  switch (reason.code) {
    case 'slider': {
      return {
        key: SLIDERS[reason.setting] ?? 'darkroom_import_unknown',
        values: { setting },
        note:
          reason.limitedTo === null
            ? undefined
            : { key: 'darkroom_import_limited', values: { value: reason.limitedTo } },
      };
    }
    case 'white-balance-converted': {
      return {
        key: 'darkroom_import_white_balance_converted',
        values: { temperature: reason.temperature, tint: reason.tint },
      };
    }
    case 'white-balance-limited': {
      const values = { temperature: reason.temperature, tint: reason.tint };
      const tintNote =
        reason.tintCut === null
          ? undefined
          : ({ key: 'darkroom_import_tint_cut', values: { cut: reason.tintCut } } as const);
      const kelvinNote =
        reason.kelvinFrom === null
          ? undefined
          : ({
              key: 'darkroom_import_temperature_cut',
              values: { from: reason.kelvinFrom, to: reason.kelvinTo ?? 0 },
            } as const);
      return {
        key: 'darkroom_import_white_balance_limited',
        values,
        note: tintNote ?? kelvinNote,
        also: tintNote && kelvinNote,
      };
    }
    case 'white-balance-no-as-shot': {
      return { key: 'darkroom_import_white_balance_no_as_shot', values: {} };
    }
    case 'white-balance-relative': {
      return { key: 'darkroom_import_white_balance_relative', values: {} };
    }
    case 'white-balance-unrecorded': {
      return { key: 'darkroom_import_white_balance_unrecorded', values: { mode: reason.mode } };
    }
    case 'grain-pattern': {
      return { key: 'darkroom_import_grain_pattern', values: {} };
    }
    case 'black-and-white': {
      return { key: 'darkroom_import_black_and_white', values: {} };
    }
    case 'profile-vsco': {
      return { key: 'darkroom_import_profile_vsco', values: { profile: reason.profile } };
    }
    case 'profile-acr': {
      return { key: 'darkroom_import_profile_acr', values: { profile: reason.profile } };
    }
    case 'profile-camera-matching':
    case 'profile-adaptive':
    case 'profile-other': {
      return { key: 'darkroom_import_profile_unavailable', values: { profile: reason.profile } };
    }
    case 'profile-none': {
      return { key: 'darkroom_import_profile_none', values: {} };
    }
    case 'profile-adobe': {
      return { key: 'darkroom_import_profile_adobe', values: { profile: reason.profile } };
    }
    case 'look-adobe-color': {
      return {
        key: 'darkroom_import_look_adobe_color',
        values: {},
        note:
          reason.amount === null
            ? undefined
            : { key: 'darkroom_import_look_amount', values: { amount: reason.amount } },
      };
    }
    case 'look-adobe': {
      return { key: 'darkroom_import_profile_unavailable', values: { profile: reason.look } };
    }
    case 'look-creative': {
      return { key: 'darkroom_import_look_creative', values: { look: reason.look } };
    }
    case 'process-old': {
      return { key: 'darkroom_import_process_old', values: { version: reason.version } };
    }
    case 'legacy-dropped': {
      return { key: 'darkroom_import_legacy', values: { setting } };
    }
    case 'not-a-number': {
      return { key: 'darkroom_import_not_a_number', values: { setting, value: reason.value } };
    }
    case 'curve-unreadable': {
      return { key: 'darkroom_import_curve_unreadable', values: { setting, points: reason.points } };
    }
    case 'lens-profile-unavailable': {
      return {
        key: 'darkroom_import_lens_profile_unavailable',
        values: { profile: reason.profile, used: selectKey(reason.used), name: reason.usedName ?? '' },
      };
    }
    case 'lens-unsupported': {
      return { key: 'darkroom_import_lens_unsupported', values: { setting } };
    }
    case 'masks': {
      return { key: 'darkroom_import_masks', values: { count: reason.count } };
    }
    case 'mask-range': {
      return { key: 'darkroom_import_mask_range', values: { mask: reason.mask, range: reason.range } };
    }
    case 'mask-ai': {
      return { key: 'darkroom_import_mask_ai', values: { mask: reason.mask } };
    }
    case 'mask-shape': {
      return { key: 'darkroom_import_mask_shape', values: { mask: reason.mask, shape: reason.shape } };
    }
    case 'mask-settings': {
      return {
        key: 'darkroom_import_mask_settings',
        values: { mask: reason.mask, settings: reason.settings.map((name) => name.replace(/^Local/, '')).join(', ') },
      };
    }
    case 'mask-unrendered': {
      return {
        key: 'darkroom_import_mask_unrendered',
        values: { mask: reason.mask, settings: reason.settings.map((name) => name.replace(/^Local/, '')).join(', ') },
      };
    }
    case 'mask-limits': {
      return { key: 'darkroom_import_mask_limits', values: {} };
    }
    case 'mask-amount': {
      return {
        key: 'darkroom_import_mask_amount',
        values: { mask: reason.mask, amount: reason.amount, limitedTo: reason.limitedTo },
      };
    }
    case 'mask-photo-size': {
      return { key: 'darkroom_import_mask_photo_size', values: { mask: reason.mask } };
    }
    case 'crop': {
      return {
        key: 'darkroom_import_crop',
        values: { setting },
        note:
          reason.limitedTo === null
            ? undefined
            : { key: 'darkroom_import_limited', values: { value: reason.limitedTo } },
      };
    }
    case 'crop-off':
    case 'crop-empty': {
      return { key: 'darkroom_import_crop_dropped', values: { setting } };
    }
    default: {
      return { key: 'darkroom_import_unknown', values: { setting } };
    }
  }
};

/** The popover's lines: approximated first, then dropped; missing features once each, with a count. */
export const flagRows = (flags: ImportFlag[]): FlagRow[] => {
  const rows: FlagRow[] = [];
  const missing = new Map<MissingFeature, FlagRow>();
  const develop = new Map<DevelopControl, FlagRow>();
  for (const flag of flagsToShow(flags)) {
    const kind = flag.kind as FlagRow['kind'];
    if (flag.reason.code === 'not-yet') {
      const row = missing.get(flag.reason.feature);
      if (row) {
        row.settings.push(flag.setting);
        row.values.count = row.settings.length;
        continue;
      }
      const created: FlagRow = {
        kind,
        settings: [flag.setting],
        code: 'not-yet',
        key: MISSING[flag.reason.feature],
        values: { count: 1 },
      };
      missing.set(flag.reason.feature, created);
      rows.push(created);
      continue;
    }
    if (flag.reason.code === 'develop') {
      const { control, limitedTo } = flag.reason;
      const row = develop.get(control);
      if (row) {
        row.settings.push(flag.setting);
        row.values.count = row.settings.length;
        continue;
      }
      const created: FlagRow = {
        kind,
        settings: [flag.setting],
        code: 'develop',
        key: DEVELOP[control],
        values: { count: 1 },
        note: limitedTo === null ? undefined : { key: 'darkroom_import_limited', values: { value: limitedTo } },
      };
      develop.set(control, created);
      rows.push(created);
      continue;
    }
    rows.push({ kind, settings: [flag.setting], code: flag.reason.code, ...wording(flag) });
  }
  return rows;
};
