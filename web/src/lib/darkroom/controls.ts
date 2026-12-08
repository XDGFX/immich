// Immich fork: the develop panels in engine order, and how each slider looks. Ranges and defaults
// come from the edit model's part schemas; this adds only labels, ramps and formatting.
import { PART_SCHEMAS, type PanelPartName as PartName, type Parts } from '@immich/edit-model';
import type { Translations } from 'svelte-i18n';

/** A hairline ramp showing what a control does, with a swatch at each end. */
export type Ramp = { stops: string[]; capLeft?: string; capRight?: string; texture?: 'grain' | 'stripes' };

export type Control = {
  part: PartName;
  key: string;
  label: Translations;
  min: number;
  max: number;
  step: number;
  default: number;
  ramp: Ramp;
  format: (value: number) => string;
  /** Holds a value the slider was moved to within what the rest of the edit allows. */
  limit?: (value: number, parts: Parts) => number;
};

export type Panel = {
  part: PartName;
  label: Translations;
  icon: string;
  groups: { label?: Translations; controls: Control[]; editor?: GroupEditor }[];
};

/** A group's own editor, drawn above its sliders (develop-controls.ts, DevelopGroupEditor.svelte). */
export type GroupEditor =
  'curve' | 'mixer' | 'vignette-style' | 'halation' | 'loupe' | 'film-development' | 'film-paper' | 'film-grain';

const SPECTRUM = ['#c5584c', '#c79a4f', '#8fb05a', '#55a99f', '#5d7fc4', '#9a62b8'];
const CONIC = `conic-gradient(${[...SPECTRUM, SPECTRUM[0]].join(',')})`;
const NOISE =
  "url(\"data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='40' height='40'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='1.4' numOctaves='1' seed='7'/><feColorMatrix values='0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 3 -1.3'/></filter><rect width='40' height='40' filter='url(%23n)'/></svg>\"),#5c5c5c";

const signed = (value: number) => (value > 0 ? `+${value}` : String(value));
const integer = (value: number) => signed(Math.round(value));
export const plain = (value: number) => String(Math.round(value));
const percent = (value: number) => `${Math.round(value)} %`;
/** Signed with a true minus, as the temperature is: `+1.50`, `−0.25`, `0.00`. */
const signedFixed = (value: number, places: number) =>
  `${value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(value).toFixed(places)}`;
/** Stops, as exposure is set. */
export const ev = (value: number) => `${signedFixed(value, 2)} EV`;
/** Degrees of hue, signed. */
export const degrees = (value: number) => `${signedFixed(Math.round(value), 0)}°`;
/** A 0–1 share, as a percentage. */
export const share = (value: number) => `${Math.round(value * 100)} %`;
/** The temperature that leaves the photo's light as shot. */
const AS_SHOT_KELVIN = PART_SCHEMAS.light.temperature.default;

export const control = (
  part: PartName,
  key: string,
  label: Translations,
  ramp: Ramp,
  format: (value: number) => string = integer,
): Control => {
  const field = (
    PART_SCHEMAS[part] as Record<string, { kind: string; default: unknown; min?: number; max?: number; step?: number }>
  )[key];
  if (field.kind !== 'number') {
    throw new Error(`${part}.${key} is not a slider`);
  }
  return {
    part,
    key,
    label,
    ramp,
    format,
    min: field.min!,
    max: field.max!,
    step: field.step!,
    default: field.default as number,
  };
};

export const grey = (from = '#4a4a4a', to = '#8a8a8a'): Ramp => ({ stops: [from, to] });

const gradeBand = (band: 'shadows' | 'midtones' | 'highlights', label: Translations) => ({
  label,
  controls: [
    control('grade', `${band}Warmth`, 'darkroom_control_warmth', { stops: ['#6f93c4', '#a9a9a9', '#d29e5e'] }),
    control('grade', `${band}Tint`, 'darkroom_control_tint', { stops: ['#77a473', '#a9a9a9', '#b57eae'] }),
    control('grade', `${band}Level`, 'darkroom_control_level', grey('#1a1a1a', '#d8d8d8')),
  ],
});

const scale = (key: string, label: Translations) => control('lens', key, label, grey('#3c3c3c', '#b0b0b0'), plain);

/**
The Lens panel's sliders, which the panel draws itself (LensPanel.svelte): Lightroom's three
scales follow the correction in use, and the manual ones work whatever the panel's switch says.
*/
export const LENS_GROUPS: Record<'scales' | 'manual', { label: Translations; controls: Control[] }> = {
  scales: {
    label: 'darkroom_group_lens_scales',
    controls: [
      scale('distortionScale', 'darkroom_control_distortion'),
      scale('vignettingScale', 'darkroom_control_vignetting'),
      scale('chromaticAberrationScale', 'darkroom_control_chromatic_aberration'),
    ],
  },
  manual: {
    label: 'darkroom_group_lens_manual',
    controls: [
      control('lens', 'manualDistortion', 'darkroom_control_manual_distortion', grey()),
      control('lens', 'vignetteAmount', 'darkroom_control_vignette_amount', grey('#1a1a1a', '#d8d8d8')),
      control('lens', 'vignetteMidpoint', 'darkroom_control_vignette_midpoint', grey(), plain),
    ],
  },
};

/** The develop panels, in the engine's order. */
export const PANELS: Panel[] = [
  {
    part: 'film',
    label: 'darkroom_panel_film',
    icon: 'film',
    groups: [
      {
        controls: [control('film', 'strength', 'darkroom_control_strength', { stops: ['#5c5c5c', '#b8834f'] }, plain)],
      },
      {
        label: 'darkroom_group_development',
        editor: 'film-development',
        controls: [control('film', 'expired', 'darkroom_control_expired', { stops: ['#8a8a8a', '#b59a6a'] }, plain)],
      },
      { label: 'darkroom_group_print', editor: 'film-paper', controls: [] },
    ],
  },
  { part: 'lens', label: 'darkroom_panel_lens', icon: 'lens', groups: [] },
  {
    part: 'light',
    label: 'darkroom_panel_light',
    icon: 'light',
    groups: [
      {
        label: 'darkroom_group_white_balance',
        controls: [
          control(
            'light',
            'temperature',
            'darkroom_control_temperature',
            { stops: ['#6f93c4', '#a9a9a9', '#d29e5e'] },
            // Relative to the scene's own light (edit.ts): its default leaves the photo as shot.
            (value) => {
              const shift = Math.round(value - AS_SHOT_KELVIN);
              return shift === 0 ? '±0 K' : `${shift > 0 ? '+' : '−'}${Math.abs(shift)} K`;
            },
          ),
          control('light', 'tint', 'darkroom_control_tint', { stops: ['#77a473', '#a9a9a9', '#b57eae'] }),
        ],
      },
      {
        label: 'darkroom_group_tone',
        controls: [
          control('light', 'exposure', 'darkroom_control_exposure', { stops: ['#0b0b0b', '#ececec'] }, ev),
          control('light', 'contrast', 'darkroom_control_contrast', {
            stops: ['#666', '#666'],
            capRight: 'linear-gradient(90deg,#0b0b0b 50%,#ececec 50%)',
            texture: 'stripes',
          }),
          control('light', 'highlights', 'darkroom_control_highlights', { stops: ['#5e5e5e', '#efefef'] }),
          control('light', 'shadows', 'darkroom_control_shadows', { stops: ['#050505', '#6a6a6a'] }),
          control('light', 'whites', 'darkroom_control_whites', { stops: ['#9c9c9c', '#fff'] }),
          control('light', 'blacks', 'darkroom_control_blacks', { stops: ['#000', '#4c4c4c'] }),
        ],
      },
    ],
  },
  {
    part: 'colour',
    label: 'darkroom_panel_colour',
    icon: 'colour',
    groups: [
      {
        controls: [
          control('colour', 'vibrance', 'darkroom_control_vibrance', { stops: ['#8c8c8c', '#c28a6c'] }),
          control('colour', 'saturation', 'darkroom_control_saturation', {
            stops: ['#8a8a8a', ...SPECTRUM.slice(1, 6)],
            capRight: CONIC,
          }),
        ],
      },
    ],
  },
  {
    part: 'grade',
    label: 'darkroom_panel_grade',
    icon: 'grade',
    groups: [
      gradeBand('shadows', 'darkroom_group_shadows'),
      gradeBand('midtones', 'darkroom_group_midtones'),
      gradeBand('highlights', 'darkroom_group_highlights'),
    ],
  },
  {
    part: 'grain',
    label: 'darkroom_panel_grain',
    icon: 'grain',
    // Every grain in one place: the film's own, as a share of the film's (with a film set), and
    // the grain added on top of the whole picture. Halation's one place is the Effects panel.
    groups: [
      {
        label: 'darkroom_group_film_grain',
        editor: 'film-grain',
        controls: [
          control(
            'film',
            'grain',
            'darkroom_control_film_grain',
            { stops: ['#5c5c5c', '#5c5c5c'], capRight: NOISE, texture: 'grain' },
            percent,
          ),
          control('film', 'grainSize', 'darkroom_control_grain_size', grey(), percent),
          control('film', 'colourGrain', 'darkroom_control_colour_grain', { stops: ['#8a8a8a', '#b57eae'] }, percent),
        ],
      },
      {
        label: 'darkroom_group_added_grain',
        controls: [
          control(
            'grain',
            'amount',
            'darkroom_control_amount',
            { stops: ['#5c5c5c', '#5c5c5c'], capRight: NOISE, texture: 'grain' },
            plain,
          ),
          control('grain', 'size', 'darkroom_control_size', grey(), plain),
          control('grain', 'roughness', 'darkroom_control_roughness', grey(), plain),
        ],
      },
    ],
  },
];
