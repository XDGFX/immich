// The edit: what the editor saves for one original. Parts are keyed by panel, in engine order.
// Each part's schema is the single source for its fields' defaults and ranges: the sidecar codec,
// the engine request and the editor's sliders all read it.

import { COLOUR_DEVELOP_FIELDS, DETAIL_PART, EFFECTS_PART, LIGHT_DEVELOP_FIELDS } from './develop-fields.js';
import { choice, defaultValue, enabled, number, optionalString, sameValue, type Field, type ValueOf } from './field.js';
import type { MasksPart } from './masks.js';

export type { Field } from './field.js';

/** The `ff:` layout this build writes. Older layouts are migrated on read (migrations.ts). */
export const FORMAT_VERSION = 1;

/** The engine behaviour new edits are made with (ADR 0002). */
export const PROCESS_VERSION = 1;

/**
 * Adobe's camera profiles an edit can name. Their files are never in this repo, an image or the
 * bundle: immich-render reads them from a profiles folder, and an original may have none of them.
 */
export const CAMERA_PROFILES = ['Adobe Standard', 'Adobe Color'] as const;
export type CameraProfileName = (typeof CAMERA_PROFILES)[number];

/** Fotufilm's film settings that are choices: bleach bypass, grain model and mottle. */
export const FILM_BLEACH = ['off', 'half', 'full'] as const;
export const FILM_GRAIN_MODELS = ['standard', 'film'] as const;
export const FILM_GRAIN_MOTTLE = ['film', 'none', 'light', 'moderate', 'heavy', 'maximum'] as const;
export type FilmBleach = (typeof FILM_BLEACH)[number];
export type FilmGrainModel = (typeof FILM_GRAIN_MODELS)[number];
export type FilmGrainMottle = (typeof FILM_GRAIN_MOTTLE)[number];

/** The parts that are panels with a switch: every part but the camera profile and the crop (a mode). */
export type PanelPartName = Exclude<PartName, 'cameraProfile' | 'crop'>;

/**
 * Every part, in engine order. Controls that are Lightroom's take its ranges (ADR 0003); the white
 * balance, film grain and halation are Fotufilm's own, in Fotufilm's units. toEngineRequest maps
 * each field onto the engine request (engine/request/README.md).
 */
export const PART_SCHEMAS = {
  cameraProfile: {
    /**
     * How the original's colours are first read: one of Adobe's camera profiles by name
     * (CAMERA_PROFILES), rendered from Adobe's own files when they are available, or null for
     * Camera default, the raw's own colour as Fotufilm reads it.
     */
    name: optionalString(),
  },
  /**
   * Crop mode's part, in Lightroom's parameters (ADR 0003). Order, as the engine's request version 4
   * has it: lens correction, the quarter turns, the mirror, then straighten and crop. `left`, `top`,
   * `right` and `bottom` are Lightroom's `crs:CropLeft`… copied across: two opposite corners of the
   * crop rectangle, (left, top) and (right, bottom), as fractions of the turned and mirrored
   * photograph, the rectangle's sides turned `angle` degrees clockwise (crop.ts `frameOf`).
   */
  crop: {
    top: number(0, 0, 1, 0.0001),
    left: number(0, 0, 1, 0.0001),
    bottom: number(1, 0, 1, 0.0001),
    right: number(1, 0, 1, 0.0001),
    /** Straighten, degrees: Lightroom's `crs:CropAngle`. */
    angle: number(0, -45, 45, 0.01),
    /** Clockwise quarter turns. */
    quarterTurns: number(0, 0, 3),
    /** Mirrored left to right, after the turns. */
    mirror: enabled(false),
  },
  film: {
    enabled: enabled(),
    stock: optionalString(),
    /** Lightroom's profile Amount, %. */
    strength: number(100, 0, 200),
    /** The film's own grain, % of the stock's. */
    grain: number(100, 0, 200),
    /** The film's halation, stops from the stock's own. */
    halation: number(0, -6, 6, 0.1),
    // Fotufilm's own film settings (engine/request/README.md, request version 6): the film's
    // profile is solved again at them, by the browser's profile builder and the Linux host alike.
    /**
     * Push or pull development, stops. Each film develops at its own few stops (the browser
     * bundle's `stocks()`); one it does not renders as normal development.
     */
    push: number(0, -2, 2, 0.0001),
    /** Bleach bypass: silver left in a colour negative. */
    bleach: choice(FILM_BLEACH, 'off'),
    /** Years the film was kept past its expiry, at room temperature. */
    expired: number(0, 0, 20),
    /** How the film's grain is made: Fotufilm's standard RMS grain, or crystals on the film. */
    grainModel: choice(FILM_GRAIN_MODELS, 'standard'),
    /** Larger, softer clusters in the grain: the film's own, or an amount of them. */
    grainMottle: choice(FILM_GRAIN_MOTTLE, 'film'),
    /** The film grain model's crystal size, % of the film's (50–400). */
    grainSize: number(100, 50, 400, 5),
    /** The film grain model's colour speckle, % of each layer's own (0 is one shared grain). */
    colourGrain: number(100, 0, 100),
    /**
     * The print paper: the output medium the film is printed, scanned or viewed on, one of the
     * film's own (the browser bundle's `stocks()`) by Fotufilm's id; null is the film's own.
     */
    medium: optionalString(),
  },
  lens: {
    /** Lightroom's Enable Profile Corrections: whether the profile corrects. Built-in correction does not follow it. */
    enabled: enabled(),
    /** Correct by the original's own data whenever no profile is in use (lens.ts). */
    builtIn: enabled(false),
    /** The lens profile, by where it comes from: `adobe`, `lensfun` or none (lens.ts, lensProfileOf). */
    profileSource: optionalString(),
    /** Adobe's profile: its name as Lightroom shows it, its `.lcp` file's name and that file's MD5. */
    profileName: optionalString(),
    profileFile: optionalString(),
    profileDigest: optionalString(),
    /** The profile's lens: Lensfun's own spelling for a Lensfun lens. */
    profileMaker: optionalString(),
    profileModel: optionalString(),
    /** Lightroom's three scales of the profile's (or built-in data's) correction, %. */
    distortionScale: number(100, 0, 200),
    vignettingScale: number(100, 0, 200),
    chromaticAberrationScale: number(100, 0, 200),
    /** Manual corrections on top of the profile, Lightroom's. */
    manualDistortion: number(0, -100, 100),
    vignetteAmount: number(0, -100, 100),
    vignetteMidpoint: number(50, 0, 100),
  },
  light: {
    enabled: enabled(),
    /**
     * Kelvin relative to the scene's own light: 6504 leaves it as shot. As Lightroom's, the light
     * named is balanced away, so lower is cooler and higher warmer (engine/request/README.md).
     */
    temperature: number(6504, 2500, 12_000, 1),
    /** Green (−) to magenta (+), Δuv × 10⁴. */
    tint: number(0, -100, 100),
    exposure: number(0, -5, 5, 0.05),
    contrast: number(0, -100, 100),
    highlights: number(0, -100, 100),
    shadows: number(0, -100, 100),
    whites: number(0, -100, 100),
    blacks: number(0, -100, 100),
    ...LIGHT_DEVELOP_FIELDS,
  },
  colour: {
    enabled: enabled(),
    vibrance: number(0, -100, 100),
    saturation: number(0, -100, 100),
    ...COLOUR_DEVELOP_FIELDS,
  },
  detail: DETAIL_PART,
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
  effects: EFFECTS_PART,
} as const satisfies Record<string, Record<string, Field>>;

export type PartName = keyof typeof PART_SCHEMAS;
export const PART_NAMES = Object.keys(PART_SCHEMAS) as PartName[];
export const PANEL_PART_NAMES = PART_NAMES.filter(
  (name): name is PanelPartName => name !== 'cameraProfile' && name !== 'crop',
);

export type Part<P extends PartName> = {
  -readonly [K in keyof (typeof PART_SCHEMAS)[P]]: ValueOf<(typeof PART_SCHEMAS)[P][K]>;
};
/** Every part with a schema, and the masks: a list, with its own shape and codec (masks.ts). */
export type Parts = { [P in PartName]: Part<P> } & { masks: MasksPart };

export type CameraProfilePart = Part<'cameraProfile'>;
export type CropPart = Part<'crop'>;
export type FilmPart = Part<'film'>;
export type LensPart = Part<'lens'>;
export type LightPart = Part<'light'>;
export type ColourPart = Part<'colour'>;
export type GradePart = Part<'grade'>;
export type GrainPart = Part<'grain'>;
export type DetailPart = Part<'detail'>;
export type EffectsPart = Part<'effects'>;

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
  Object.fromEntries(Object.entries(PART_SCHEMAS[name]).map(([key, field]) => [key, defaultValue(field)])) as Part<P>;

export const defaultParts = (): Parts => ({
  ...(Object.fromEntries(PART_NAMES.map((name) => [name, defaultPart(name)])) as { [P in PartName]: Part<P> }),
  masks: [],
});

export const newEdit = ({ id, name, parts }: { id: string; name: string; parts?: Parts }): Edit => ({
  id,
  name,
  formatVersion: FORMAT_VERSION,
  processVersion: PROCESS_VERSION,
  importedFrom: null,
  parts: parts ?? defaultParts(),
});

/**
 * Whether an edit changes nothing: every part at its default. Saving one is how Camera original is
 * made current again, so Immich shows the original unedited.
 */
export const isUnedited = (edit: Pick<Edit, 'parts'>) =>
  (edit.parts.masks ?? []).length === 0 &&
  PART_NAMES.every((name) =>
    Object.entries(PART_SCHEMAS[name] as Record<string, Field>).every(([key, field]) =>
      sameValue(field, (edit.parts[name] as Record<string, unknown>)[key], field.default),
    ),
  );

/** Whether an edit was made on an older process version than `current`, and can be updated. */
export const isOldProcess = (edit: Pick<Edit, 'processVersion'>, current: number = PROCESS_VERSION) =>
  edit.processVersion < current;

/**
 * The edit moved to the `current` process version, as a new edit: the old one is kept as it is
 * (ADR 0002), so updating never changes how an existing edit looks.
 */
export const updatedProcess = (
  edit: Edit,
  { id, current = PROCESS_VERSION }: { id: string; current?: number },
): Edit => ({
  ...(JSON.parse(JSON.stringify(edit)) as Edit),
  id,
  processVersion: current,
});

/** Whether a field has moved from its default: the editor marks such values in the accent colour. */
export const isChanged = <P extends PartName>(part: P, key: keyof Part<P> & string, value: unknown) => {
  const field = (PART_SCHEMAS[part] as Record<string, Field>)[key];
  return !sameValue(field, value, field.default);
};
