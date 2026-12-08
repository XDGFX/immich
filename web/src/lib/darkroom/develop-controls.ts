// Immich fork: the develop panels with every control: the basic ones (controls.ts) plus presence,
// the tone curve, the colour mixer, split toning, calibration, Detail and Effects. A group with an
// editor of its own (the curve, the mixer's bands, the 1:1 view, halation) names it; the rest are
// plain sliders.
import { PANELS, control, grey, plain, share, type Control, type Panel, type Ramp } from '#lib/darkroom/controls.ts';
import {
  HSL_BANDS,
  PART_SCHEMAS,
  bandKey,
  offers,
  sameValue,
  splitRange,
  type CurveChannel,
  type Field,
  type HslBand,
  type PanelPartName,
  type Parts,
  type SplitKey,
} from '@immich/edit-model';
import type { Translations } from 'svelte-i18n';

/** What the colour mixer shows: one of HSL's three axes, or the black-and-white mix in their place. */
export const HSL_AXES = ['hue', 'saturation', 'luminance'] as const;
export type HslAxis = (typeof HSL_AXES)[number];
export type MixerAxis = HslAxis | 'mix';

export const AXIS_LABELS: Record<MixerAxis, Translations> = {
  hue: 'darkroom_mixer_hue',
  saturation: 'darkroom_mixer_saturation',
  luminance: 'darkroom_mixer_luminance',
  mix: 'darkroom_mixer_black_and_white',
};

export const CURVE_CHANNEL_LABELS: Record<CurveChannel, Translations> = {
  rgb: 'darkroom_curve_rgb',
  red: 'darkroom_curve_red',
  green: 'darkroom_curve_green',
  blue: 'darkroom_curve_blue',
};

/** Each band's colour on the sliders, muted so the accent stays the only strong red. */
export const BAND_COLOURS: Record<HslBand, string> = {
  red: '#c5584c',
  orange: '#c98a4b',
  yellow: '#c9b458',
  green: '#6fae5e',
  aqua: '#55a99f',
  blue: '#5d7fc4',
  purple: '#8a62b8',
  magenta: '#b85fa3',
};

const BAND_LABELS: Record<HslBand, Translations> = {
  red: 'darkroom_band_red',
  orange: 'darkroom_band_orange',
  yellow: 'darkroom_band_yellow',
  green: 'darkroom_band_green',
  aqua: 'darkroom_band_aqua',
  blue: 'darkroom_band_blue',
  purple: 'darkroom_band_purple',
  magenta: 'darkroom_band_magenta',
};

const neighbour = (band: HslBand, offset: number) =>
  BAND_COLOURS[HSL_BANDS[(HSL_BANDS.indexOf(band) + offset + HSL_BANDS.length) % HSL_BANDS.length]];
const shade = (colour: string, towards: string, share: number) =>
  `color-mix(in srgb, ${colour} ${100 - share}%, ${towards})`;

const bandRamp = (axis: MixerAxis, band: HslBand): Ramp => {
  const colour = BAND_COLOURS[band];
  switch (axis) {
    case 'hue': {
      // Hue turns a band toward the one after it at +100, the one before at −100.
      return { stops: [neighbour(band, -1), colour, neighbour(band, 1)] };
    }
    case 'saturation': {
      return { stops: ['#8a8a8a', colour] };
    }
    case 'luminance': {
      return { stops: [shade(colour, '#000', 65), colour, shade(colour, '#fff', 45)] };
    }
    case 'mix': {
      return { stops: ['#2a2a2a', '#d0d0d0'], capLeft: colour, capRight: colour };
    }
  }
};

/** The mixer's eight sliders for each axis. */
export const MIXER_CONTROLS = Object.fromEntries(
  ([...HSL_AXES, 'mix'] as const).map((axis) => [
    axis,
    HSL_BANDS.map((band) => control('colour', bandKey(axis, band), BAND_LABELS[band], bandRamp(axis, band))),
  ]),
) as Record<MixerAxis, Control[]>;

const HUE_WHEEL: Ramp = { stops: [...HSL_BANDS.map((band) => BAND_COLOURS[band]), BAND_COLOURS.red] };
const degrees = (value: number) => `${Math.round(value)}°`;
const tintRamp: Ramp = { stops: ['#77a473', '#a9a9a9', '#b57eae'] };

const calibration = (
  primary: 'Red' | 'Green' | 'Blue',
  labels: { hue: Translations; saturation: Translations },
  from: HslBand,
  to: HslBand,
) => [
  control('colour', `calibration${primary}Hue`, labels.hue, { stops: [BAND_COLOURS[from], BAND_COLOURS[to]] }),
  control('colour', `calibration${primary}Saturation`, labels.saturation, {
    stops: ['#8a8a8a', BAND_COLOURS[from]],
  }),
];

/** The halation sliders: the engine's own numbers. With a film set they start from the film's. */
export const HALATION_CONTROLS: Control[] = [
  control(
    'effects',
    'halationAmount',
    'darkroom_control_halation_amount',
    { stops: ['#3c3c3c', '#d65a44'] },
    (value) => `${value.toFixed(1)} %`,
  ),
  control('effects', 'halationRadius', 'darkroom_control_radius', grey(), (value) => `${Math.round(value)} µm`),
  control('effects', 'halationColour', 'darkroom_control_halo_colour', { stops: ['#d65a44', '#e8e8e8'] }, share),
];

/** One of the parametric curve's splits: it stops short of its neighbours, which the engine needs. */
const split = (key: SplitKey, label: Translations): Control => ({
  ...control('light', key, label, grey(), plain),
  limit: (value, parts) => {
    const { min, max } = splitRange(parts.light, key);
    return Math.min(max, Math.max(min, value));
  },
});

/** The Film panel's sliders act through a stock: with No film they have nothing to change. */
export const needsAFilm = (control: Control, parts: Parts) => control.part === 'film' && parts.film.stock === null;

/**
Whether a slider means anything for this edit: the film grain model's size and colour only with
that model, and its colour only for a colour film. One that does not is not shown.
*/
export const offered = (control: Control, parts: Parts) => {
  if (control.part !== 'film' || (control.key !== 'grainSize' && control.key !== 'colourGrain')) {
    return true;
  }
  return parts.film.grainModel === 'film' && (control.key === 'grainSize' || offers(parts.film.stock).colourGrain);
};

const LIGHT_GROUPS: Panel['groups'] = [
  {
    label: 'darkroom_group_presence',
    controls: [
      control('light', 'texture', 'darkroom_control_texture', grey()),
      control('light', 'clarity', 'darkroom_control_clarity', grey()),
      control('light', 'dehaze', 'darkroom_control_dehaze', { stops: ['#9a9a9a', '#3e3e3e'] }),
    ],
  },
  {
    label: 'darkroom_group_curve',
    editor: 'curve',
    controls: [
      control('light', 'curveHighlights', 'darkroom_control_curve_highlights', grey('#8a8a8a', '#efefef')),
      control('light', 'curveLights', 'darkroom_control_curve_lights', grey('#5e5e5e', '#c8c8c8')),
      control('light', 'curveDarks', 'darkroom_control_curve_darks', grey('#2a2a2a', '#8a8a8a')),
      control('light', 'curveShadows', 'darkroom_control_curve_shadows', grey('#050505', '#6a6a6a')),
      split('curveShadowSplit', 'darkroom_control_shadow_split'),
      split('curveMidtoneSplit', 'darkroom_control_midtone_split'),
      split('curveHighlightSplit', 'darkroom_control_highlight_split'),
    ],
  },
];

const COLOUR_GROUPS: Panel['groups'] = [
  { label: 'darkroom_group_mixer', editor: 'mixer', controls: [] },
  {
    label: 'darkroom_group_split_toning',
    controls: [
      control('colour', 'splitHighlightHue', 'darkroom_control_highlight_hue', HUE_WHEEL, degrees),
      control('colour', 'splitHighlightSaturation', 'darkroom_control_highlight_saturation', grey(), plain),
      control('colour', 'splitBalance', 'darkroom_control_balance', grey('#2a2a2a', '#d0d0d0')),
      control('colour', 'splitShadowHue', 'darkroom_control_shadow_hue', HUE_WHEEL, degrees),
      control('colour', 'splitShadowSaturation', 'darkroom_control_shadow_saturation', grey(), plain),
    ],
  },
  {
    label: 'darkroom_group_calibration',
    controls: [
      control('colour', 'calibrationShadowTint', 'darkroom_control_shadow_tint', tintRamp),
      // Each primary turns toward the next: red toward green, green toward blue, blue toward red.
      ...calibration(
        'Red',
        { hue: 'darkroom_control_red_hue', saturation: 'darkroom_control_red_saturation' },
        'red',
        'orange',
      ),
      ...calibration(
        'Green',
        { hue: 'darkroom_control_green_hue', saturation: 'darkroom_control_green_saturation' },
        'green',
        'aqua',
      ),
      ...calibration(
        'Blue',
        { hue: 'darkroom_control_blue_hue', saturation: 'darkroom_control_blue_saturation' },
        'blue',
        'purple',
      ),
    ],
  },
];

const DETAIL: Panel = {
  part: 'detail',
  label: 'darkroom_panel_detail',
  icon: 'detail',
  groups: [
    { editor: 'loupe', controls: [] },
    {
      label: 'darkroom_group_sharpening',
      controls: [
        control('detail', 'sharpenAmount', 'darkroom_control_amount', grey(), plain),
        control('detail', 'sharpenRadius', 'darkroom_control_radius', grey(), (value) => value.toFixed(1)),
        control('detail', 'sharpenDetail', 'darkroom_control_detail', grey(), plain),
        control('detail', 'sharpenMasking', 'darkroom_control_masking', grey(), plain),
      ],
    },
    {
      label: 'darkroom_group_noise_reduction',
      controls: [
        control('detail', 'noiseLuminance', 'darkroom_control_luminance', grey(), plain),
        control('detail', 'noiseLuminanceDetail', 'darkroom_control_luminance_detail', grey(), plain),
        control('detail', 'noiseLuminanceContrast', 'darkroom_control_luminance_contrast', grey(), plain),
        control('detail', 'noiseColour', 'darkroom_control_colour', grey(), plain),
        control('detail', 'noiseColourDetail', 'darkroom_control_colour_detail', grey(), plain),
        control('detail', 'noiseColourSmoothness', 'darkroom_control_colour_smoothness', grey(), plain),
      ],
    },
  ],
};

const EFFECTS: Panel = {
  part: 'effects',
  label: 'darkroom_panel_effects',
  icon: 'effects',
  groups: [
    {
      label: 'darkroom_group_vignette',
      editor: 'vignette-style',
      controls: [
        control('effects', 'vignetteAmount', 'darkroom_control_post_crop_vignette_amount', grey('#0b0b0b', '#ececec')),
        control('effects', 'vignetteMidpoint', 'darkroom_control_midpoint', grey(), plain),
        control('effects', 'vignetteRoundness', 'darkroom_control_roundness', grey()),
        control('effects', 'vignetteFeather', 'darkroom_control_feather', grey(), plain),
        control('effects', 'vignetteHighlights', 'darkroom_control_highlights', grey('#5e5e5e', '#efefef'), plain),
      ],
    },
    { label: 'darkroom_group_halation', editor: 'halation', controls: [] },
  ],
};

const extended = (part: PanelPartName, groups: Panel['groups']): Panel => {
  const panel = PANELS.find((item) => item.part === part)!;
  return { ...panel, groups: [...panel.groups, ...groups] };
};

const basic = (part: PanelPartName) => PANELS.find((item) => item.part === part)!;

/** Every develop panel, in the engine's order. */
export const DEVELOP_PANELS: Panel[] = [
  basic('film'),
  basic('lens'),
  extended('light', LIGHT_GROUPS),
  extended('colour', COLOUR_GROUPS),
  DETAIL,
  basic('grade'),
  basic('grain'),
  EFFECTS,
];

/** Fields that say how a part is used, not a value someone moved. */
const NOT_COUNTED = new Set(['enabled', 'ownHalation', 'builtIn']);

/** How many of a panel's values have moved from their defaults: the number beside its title. */
export const changedCount = (part: PanelPartName, parts: Parts) =>
  Object.entries(PART_SCHEMAS[part] as Record<string, Field>).filter(
    ([key, field]) =>
      field.kind !== 'optional-string' &&
      !NOT_COUNTED.has(key) &&
      !sameValue(field, (parts[part] as Record<string, unknown>)[key], field.default),
  ).length;

/**
Whether a slider's name, as `t` translates it, is shared by another slider in its panel (two
"Highlights" in Light, two "Amount" in Effects): such a slider is named with its group as well, so a
screen reader can tell them apart. Effects counts its halation sliders, which its editor draws.
*/
export const nameRepeats = (part: PanelPartName, label: Translations, t: (key: Translations) => string) => {
  const panel = DEVELOP_PANELS.find((item) => item.part === part);
  const labels = [
    ...(panel?.groups.flatMap((group) => group.controls.map((each) => each.label)) ?? []),
    ...(part === 'effects' ? HALATION_CONTROLS.map((each) => each.label) : []),
  ];
  const name = t(label);
  return labels.filter((each) => t(each) === name).length > 1;
};

/** The fields a dependent slider waits on, and what to call them: it acts once any is off rest. */
type Wait = { on: string[]; label: Translations };
const CURVE: Wait = {
  on: ['curveShadows', 'curveDarks', 'curveLights', 'curveHighlights'],
  label: 'darkroom_group_curve',
};
const SHARPEN: Wait = { on: ['sharpenAmount'], label: 'darkroom_control_amount' };
const VIGNETTE: Wait = { on: ['vignetteAmount'], label: 'darkroom_control_post_crop_vignette_amount' };
const HALATION: Wait = { on: ['halationAmount'], label: 'darkroom_control_halation_amount' };
const WAITS: Partial<Record<PanelPartName, Record<string, Wait>>> = {
  light: { curveShadowSplit: CURVE, curveMidtoneSplit: CURVE, curveHighlightSplit: CURVE },
  colour: {
    splitShadowHue: { on: ['splitShadowSaturation'], label: 'darkroom_control_shadow_saturation' },
    splitHighlightHue: { on: ['splitHighlightSaturation'], label: 'darkroom_control_highlight_saturation' },
    splitBalance: { on: ['splitShadowSaturation', 'splitHighlightSaturation'], label: 'darkroom_group_split_toning' },
  },
  detail: {
    sharpenRadius: SHARPEN,
    sharpenDetail: SHARPEN,
    sharpenMasking: SHARPEN,
    noiseLuminanceDetail: { on: ['noiseLuminance'], label: 'darkroom_control_luminance' },
    noiseLuminanceContrast: { on: ['noiseLuminance'], label: 'darkroom_control_luminance' },
    noiseColourDetail: { on: ['noiseColour'], label: 'darkroom_control_colour' },
    noiseColourSmoothness: { on: ['noiseColour'], label: 'darkroom_control_colour' },
  },
  effects: {
    vignetteMidpoint: VIGNETTE,
    vignetteRoundness: VIGNETTE,
    vignetteFeather: VIGNETTE,
    vignetteHighlights: VIGNETTE,
    halationRadius: HALATION,
    halationColour: HALATION,
  },
};

/**
The slider a dependent one waits for while it does nothing (a tone curve split until a curve slider
moves, sharpening's Detail until its Amount is set), or null when it acts. As in Lightroom it can
still be set ahead; it is dimmed and says what it waits for.
*/
export const waitsFor = (control: Pick<Control, 'part' | 'key'>, parts: Parts): Translations | null => {
  const wait = WAITS[control.part]?.[control.key];
  if (!wait) {
    return null;
  }
  const part = parts[control.part] as Record<string, unknown>;
  const schema = PART_SCHEMAS[control.part] as Record<string, Field>;
  return wait.on.every((key) => sameValue(schema[key], part[key], schema[key].default)) ? wait.label : null;
};
