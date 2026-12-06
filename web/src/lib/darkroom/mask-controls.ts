// Immich fork: a mask's sliders as the Safelight slider draws them. Ranges and defaults come from
// the edit model's local adjustments; this adds only labels, ramps and formatting.
import type { Control, Ramp } from '#lib/darkroom/controls.ts';
import { LOCAL_GROUPS, MASK_AMOUNT, UNRENDERED_LOCALS, type LocalGroup } from '@immich/edit-model';
import type { Translations } from 'svelte-i18n';

const signed = (value: number) => (value > 0 ? `+${value}` : String(value));
const integer = (value: number) => signed(Math.round(value));
const plain = (value: number) => String(Math.round(value));
const grey = (from = '#4a4a4a', to = '#8a8a8a'): Ramp => ({ stops: [from, to] });
const SPECTRUM = ['#c5584c', '#c79a4f', '#8fb05a', '#55a99f', '#5d7fc4', '#9a62b8'];

type Look = { label: Translations; ramp: Ramp; format?: (value: number) => string };

const LOOKS: Record<string, Look> = {
  exposure: {
    label: 'darkroom_control_exposure',
    ramp: { stops: ['#0b0b0b', '#ececec'] },
    format: (value) => (value > 0 ? `+${value.toFixed(2)}` : value.toFixed(2)),
  },
  contrast: { label: 'darkroom_control_contrast', ramp: grey('#555', '#999') },
  highlights: { label: 'darkroom_control_highlights', ramp: { stops: ['#5e5e5e', '#efefef'] } },
  shadows: { label: 'darkroom_control_shadows', ramp: { stops: ['#050505', '#6a6a6a'] } },
  whites: { label: 'darkroom_control_whites', ramp: { stops: ['#9c9c9c', '#fff'] } },
  blacks: { label: 'darkroom_control_blacks', ramp: { stops: ['#000', '#4c4c4c'] } },
  temp: { label: 'darkroom_mask_temp', ramp: { stops: ['#6f93c4', '#a9a9a9', '#d29e5e'] } },
  tint: { label: 'darkroom_control_tint', ramp: { stops: ['#77a473', '#a9a9a9', '#b57eae'] } },
  hue: { label: 'darkroom_mask_hue', ramp: { stops: [...SPECTRUM, SPECTRUM[0]] } },
  saturation: { label: 'darkroom_control_saturation', ramp: { stops: ['#8a8a8a', ...SPECTRUM.slice(1, 6)] } },
  colourHue: {
    label: 'darkroom_mask_colour',
    ramp: { stops: [...SPECTRUM, SPECTRUM[0]] },
    format: (value) => `${Math.round(value)}°`,
  },
  colourSat: { label: 'darkroom_mask_colour_amount', ramp: grey('#5c5c5c', '#c28a6c'), format: plain },
  texture: { label: 'darkroom_mask_texture', ramp: grey() },
  clarity: { label: 'darkroom_mask_clarity', ramp: grey() },
  dehaze: { label: 'darkroom_mask_dehaze', ramp: grey('#8a8a8a', '#3c3c3c') },
  sharpness: { label: 'darkroom_mask_sharpness', ramp: grey() },
  noise: { label: 'darkroom_mask_noise', ramp: grey() },
};

/** A local slider is not a part's field; the slider only reads the rest. */
const local = (key: string, field: { min: number; max: number; step: number; default: number }): Control => ({
  part: 'light',
  key,
  label: LOOKS[key].label,
  ramp: LOOKS[key].ramp,
  format: LOOKS[key].format ?? integer,
  min: field.min,
  max: field.max,
  step: field.step,
  default: field.default,
});

export const GROUP_LABELS: Record<LocalGroup, Translations> = {
  light: 'darkroom_panel_light',
  colour: 'darkroom_panel_colour',
  effects: 'darkroom_mask_group_effects',
  detail: 'darkroom_mask_group_detail',
};

/**
 * The local slider groups, in the edit model's order. A local adjustment the engine does not render
 * yet (moiré, defringe) has no slider: an imported mask keeps its value, and the import says so.
 */
export const LOCAL_CONTROLS: { group: LocalGroup; label: Translations; controls: Control[] }[] = (
  Object.entries(LOCAL_GROUPS) as [
    LocalGroup,
    Record<string, { min: number; max: number; step: number; default: number }>,
  ][]
).map(([group, fields]) => ({
  group,
  label: GROUP_LABELS[group],
  controls: Object.entries(fields)
    .filter(([key]) => !UNRENDERED_LOCALS.includes(key))
    .map(([key, field]) => local(key, field)),
}));

export const AMOUNT_CONTROL: Control = {
  part: 'light',
  key: 'amount',
  label: 'darkroom_control_amount',
  ramp: grey('#3c3c3c', '#cfcfcf'),
  format: plain,
  ...MASK_AMOUNT,
};
