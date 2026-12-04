// Immich fork: the develop panels in engine order, and how each slider looks. Ranges and defaults
// come from the edit model's part schemas; this adds only labels, ramps and formatting.
import { PART_SCHEMAS, type PartName } from '@immich/edit-model';

/** A hairline ramp showing what a control does, with a swatch at each end. */
export type Ramp = { stops: string[]; capLeft?: string; capRight?: string; texture?: 'grain' | 'stripes' };

export type Control = {
  part: PartName;
  key: string;
  label: string;
  min: number;
  max: number;
  step: number;
  default: number;
  ramp: Ramp;
  format: (value: number) => string;
};

export type Panel = { part: PartName; label: string; icon: string; groups: { label?: string; controls: Control[] }[] };

const SPECTRUM = ['#c5584c', '#c79a4f', '#8fb05a', '#55a99f', '#5d7fc4', '#9a62b8'];
const CONIC = `conic-gradient(${[...SPECTRUM, SPECTRUM[0]].join(',')})`;
const NOISE =
  "url(\"data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='40' height='40'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='1.4' numOctaves='1' seed='7'/><feColorMatrix values='0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 3 -1.3'/></filter><rect width='40' height='40' filter='url(%23n)'/></svg>\"),#5c5c5c";

const signed = (value: number) => (value > 0 ? `+${value}` : String(value));
const integer = (value: number) => signed(Math.round(value));
const plain = (value: number) => String(Math.round(value));

const control = (
  part: PartName,
  key: string,
  label: string,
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

const grey = (from = '#4a4a4a', to = '#8a8a8a'): Ramp => ({ stops: [from, to] });

const gradeBand = (band: 'shadows' | 'midtones' | 'highlights', label: string) => ({
  label,
  controls: [
    control('grade', `${band}Warmth`, 'Warmth', { stops: ['#6f93c4', '#a9a9a9', '#d29e5e'] }),
    control('grade', `${band}Tint`, 'Tint', { stops: ['#77a473', '#a9a9a9', '#b57eae'] }),
    control('grade', `${band}Level`, 'Level', grey('#1a1a1a', '#d8d8d8')),
  ],
});

/** The develop panels, in the engine's order. */
export const PANELS: Panel[] = [
  {
    part: 'film',
    label: 'Film',
    icon: 'film',
    groups: [
      {
        controls: [
          control('film', 'strength', 'Strength', { stops: ['#5c5c5c', '#b8834f'] }, plain),
          control(
            'film',
            'grain',
            'Grain',
            { stops: ['#5c5c5c', '#5c5c5c'], capRight: NOISE, texture: 'grain' },
            plain,
          ),
          control('film', 'halation', 'Halation', { stops: ['#3c3c3c', '#3c3c3c', '#d65a44'] }, (value) =>
            signed(Number(value.toFixed(1))),
          ),
        ],
      },
    ],
  },
  {
    part: 'light',
    label: 'Light',
    icon: 'light',
    groups: [
      {
        label: 'White balance',
        controls: [
          control(
            'light',
            'temperature',
            'Temperature',
            { stops: ['#6f93c4', '#a9a9a9', '#d29e5e'] },
            (value) => `${Math.round(value)} K`,
          ),
          control('light', 'tint', 'Tint', { stops: ['#77a473', '#a9a9a9', '#b57eae'] }),
        ],
      },
      {
        label: 'Tone',
        controls: [
          control('light', 'exposure', 'Exposure', { stops: ['#0b0b0b', '#ececec'] }, (value) =>
            value > 0 ? `+${value.toFixed(2)}` : value.toFixed(2),
          ),
          control('light', 'contrast', 'Contrast', {
            stops: ['#666', '#666'],
            capRight: 'linear-gradient(90deg,#0b0b0b 50%,#ececec 50%)',
            texture: 'stripes',
          }),
          control('light', 'highlights', 'Highlights', { stops: ['#5e5e5e', '#efefef'] }),
          control('light', 'shadows', 'Shadows', { stops: ['#050505', '#6a6a6a'] }),
          control('light', 'whites', 'Whites', { stops: ['#9c9c9c', '#fff'] }),
          control('light', 'blacks', 'Blacks', { stops: ['#000', '#4c4c4c'] }),
        ],
      },
    ],
  },
  {
    part: 'colour',
    label: 'Colour',
    icon: 'colour',
    groups: [
      {
        controls: [
          control('colour', 'vibrance', 'Vibrance', { stops: ['#8c8c8c', '#c28a6c'] }),
          control('colour', 'saturation', 'Saturation', {
            stops: ['#8a8a8a', ...SPECTRUM.slice(1, 6)],
            capRight: CONIC,
          }),
        ],
      },
    ],
  },
  {
    part: 'grade',
    label: 'Grade',
    icon: 'grade',
    groups: [gradeBand('shadows', 'Shadows'), gradeBand('midtones', 'Midtones'), gradeBand('highlights', 'Highlights')],
  },
  {
    part: 'grain',
    label: 'Grain',
    icon: 'grain',
    groups: [
      {
        controls: [
          control(
            'grain',
            'amount',
            'Amount',
            { stops: ['#5c5c5c', '#5c5c5c'], capRight: NOISE, texture: 'grain' },
            plain,
          ),
          control('grain', 'size', 'Size', grey(), plain),
          control('grain', 'roughness', 'Roughness', grey(), plain),
        ],
      },
    ],
  },
];
