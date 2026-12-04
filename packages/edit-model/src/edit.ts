// The edit: what the editor saves for one original. Parts are keyed by panel, in engine order.
// Each part's schema is the single source for its fields' defaults and ranges: the sidecar codec,
// the engine request and the editor's sliders all read it.

/** The `ff:` layout this build writes. Older layouts are migrated on read (migrations.ts). */
export const FORMAT_VERSION = 1;

/** The engine behaviour new edits are made with (ADR 0002). */
export const PROCESS_VERSION = 1;

type NumberField = { kind: 'number'; default: number; min: number; max: number; step: number };
type OptionalNumberField = { kind: 'optional-number'; default: null; min: number; max: number; step: number };
type BooleanField = { kind: 'boolean'; default: boolean };
type StringField = { kind: 'optional-string'; default: null };
export type Field = NumberField | OptionalNumberField | BooleanField | StringField;

const number = (value: number, min: number, max: number, step = 1): NumberField => ({
  kind: 'number',
  default: value,
  min,
  max,
  step,
});
const optionalNumber = (min: number, max: number, step = 1): OptionalNumberField => ({
  kind: 'optional-number',
  default: null,
  min,
  max,
  step,
});
const enabled = (value = true): BooleanField => ({ kind: 'boolean', default: value });
const optionalString = (): StringField => ({ kind: 'optional-string', default: null });

/**
 * Every part, in engine order. Ranges follow Lightroom's sliders (ADR 0003) except Film, Grade and
 * Film's own grain and halation, which are Fotufilm's. Optional numbers are null for "as shot".
 */
export const PART_SCHEMAS = {
  film: {
    enabled: enabled(),
    stock: optionalString(),
    strength: number(100, 0, 100),
    grain: number(100, 0, 200),
    halation: number(100, 0, 200),
  },
  light: {
    enabled: enabled(),
    temperature: optionalNumber(2000, 50_000, 50),
    tint: optionalNumber(-150, 150),
    exposure: number(0, -5, 5, 0.05),
    contrast: number(0, -100, 100),
    highlights: number(0, -100, 100),
    shadows: number(0, -100, 100),
    whites: number(0, -100, 100),
    blacks: number(0, -100, 100),
  },
  colour: {
    enabled: enabled(),
    vibrance: number(0, -100, 100),
    saturation: number(0, -100, 100),
  },
  grade: {
    enabled: enabled(),
    shadowsWarmth: number(0, -100, 100),
    shadowsTint: number(0, -100, 100),
    shadowsLevel: number(0, -100, 100),
    midtonesWarmth: number(0, -100, 100),
    midtonesTint: number(0, -100, 100),
    midtonesLevel: number(0, -100, 100),
    highlightsWarmth: number(0, -100, 100),
    highlightsTint: number(0, -100, 100),
    highlightsLevel: number(0, -100, 100),
  },
  grain: {
    enabled: enabled(),
    amount: number(0, 0, 100),
    size: number(25, 0, 100),
    roughness: number(50, 0, 100),
  },
} as const satisfies Record<string, Record<string, Field>>;

export type PartName = keyof typeof PART_SCHEMAS;
export const PART_NAMES = Object.keys(PART_SCHEMAS) as PartName[];

type ValueOf<F> = F extends NumberField
  ? number
  : F extends OptionalNumberField
    ? number | null
    : F extends BooleanField
      ? boolean
      : string | null;

export type Part<P extends PartName> = { -readonly [K in keyof (typeof PART_SCHEMAS)[P]]: ValueOf<(typeof PART_SCHEMAS)[P][K]> };
export type Parts = { [P in PartName]: Part<P> };

export type FilmPart = Part<'film'>;
export type LightPart = Part<'light'>;
export type ColourPart = Part<'colour'>;
export type GradePart = Part<'grade'>;
export type GrainPart = Part<'grain'>;

export type Edit = {
  id: string;
  name: string;
  formatVersion: number;
  processVersion: number;
  /** The `crs:` digest of the Lightroom edit this was imported from, if it was. */
  importedFrom: string | null;
  parts: Parts;
};

export const defaultPart = <P extends PartName>(name: P): Part<P> =>
  Object.fromEntries(Object.entries(PART_SCHEMAS[name]).map(([key, field]) => [key, field.default])) as Part<P>;

export const defaultParts = (): Parts =>
  Object.fromEntries(PART_NAMES.map((name) => [name, defaultPart(name)])) as Parts;

export const newEdit = ({ id, name, parts }: { id: string; name: string; parts?: Parts }): Edit => ({
  id,
  name,
  formatVersion: FORMAT_VERSION,
  processVersion: PROCESS_VERSION,
  importedFrom: null,
  parts: parts ?? defaultParts(),
});

/** Whether a field has moved from its default: the editor marks such values in the accent colour. */
export const isChanged = <P extends PartName>(part: P, key: keyof Part<P> & string, value: unknown) =>
  value !== (PART_SCHEMAS[part] as Record<string, Field>)[key].default;
