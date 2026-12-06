// Presets: named, reusable edits or parts of one, tied to no original. Applying one copies its
// settings into an edit; nothing links them afterwards.
import { PART_NAMES, type CameraProfileName, type Edit, type PartName, type Parts } from './edit.js';
import { automaticLens, lensProfileOf, lensSetByHand, withLensChoice, type OriginalLens } from './lens.js';
import { STOCKS, type FilmKind } from './stocks.js';

const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/**
 * The parts a preset can set: every part but the crop, and never the masks. Both are of one
 * photograph's content, and a preset is of none.
 */
export const PRESET_PART_NAMES = PART_NAMES.filter((name) => name !== 'crop') as PresetPartName[];
export type PresetPartName = Exclude<PartName, 'crop'>;

/** The parts a preset sets; a part it leaves out is kept from the edit it is applied to. */
export type PresetParts = Partial<Pick<Parts, PresetPartName>>;

/** Parts as a preset may hold them: anything else (a crop, masks) is left out. */
export const onlyPresetParts = (parts: Partial<Parts>): PresetParts =>
  Object.fromEntries(
    PRESET_PART_NAMES.filter((name) => parts[name] !== undefined).map((name) => [name, parts[name]]),
  ) as PresetParts;

export type Preset = {
  id: string;
  name: string;
  /** Recomputed on every save (presetDescription). */
  description: string;
  isDefault: boolean;
  parts: PresetParts;
};

/** The groups the presets panel shows, in order: by the film's kind, then no film, then partial presets. */
export const PRESET_GROUPS = ['colour-negative', 'slide', 'black-and-white', 'no-film', 'partial'] as const;
export type PresetGroup = (typeof PRESET_GROUPS)[number];

/**
 * A preset made from an edit: the chosen parts, copied. Of the lens it keeps what was set by hand:
 * `lens` is the edit's own photograph's, and without it no lens profile is kept, since none can be
 * told from the one chosen for that photograph.
 */
export const presetPartsFrom = (
  edit: Pick<Edit, 'parts'>,
  names: Iterable<PartName> = PRESET_PART_NAMES,
  { lens = null }: { lens?: OriginalLens | null } = {},
): PresetParts => {
  const chosen = new Set<PartName>(names);
  const parts = Object.fromEntries(
    PRESET_PART_NAMES.filter((name) => chosen.has(name)).map((name) => [name, copy(edit.parts[name])]),
  ) as PresetParts;
  if (parts.lens) {
    parts.lens = lens ? lensSetByHand(parts.lens, lens) : withLensChoice(parts.lens, { builtIn: false, profile: null });
  }
  return parts;
};

/** A preset that leaves some part of the edit alone. */
export const isPartialPreset = (parts: PresetParts) => PRESET_PART_NAMES.some((name) => parts[name] === undefined);

export const presetGroup = (parts: PresetParts): PresetGroup => {
  if (isPartialPreset(parts)) {
    return 'partial';
  }
  const film = parts.film!;
  const kind: FilmKind | undefined = film.enabled && film.stock ? STOCKS[film.stock]?.kind : undefined;
  return kind ?? 'no-film';
};

/** What the original offers that a preset's adaptive values are resolved against. */
export type PresetTarget = {
  /** The camera profiles immich-render can render this original with; null when unknown. */
  cameraProfiles: readonly string[] | null;
  /** What immich-render says of the original's lens; null or absent when unknown. */
  lens?: OriginalLens | null;
};

/**
 * The edit with the preset's parts copied in, its adaptive values resolved against the original.
 * White balance and tone are stored relative to the original (6504 K is as shot, exposure is a
 * change in stops), so they adapt by themselves; a camera profile the original cannot be rendered
 * with becomes Camera default, as a new edit of that original would be. A preset's lens part brings
 * its switch, scales, manual values and a profile picked by hand; the lens is otherwise corrected
 * as the automatic choice has it for this original, or as the edit had it when the original's lens
 * is unknown. The crop and the masks are the edit's own, whatever the preset holds.
 */
export const applyPreset = (edit: Edit, parts: PresetParts, target: PresetTarget): Edit => {
  const applied = copy(edit);
  for (const name of PRESET_PART_NAMES) {
    const part = parts[name];
    if (part !== undefined) {
      (applied.parts as Record<string, unknown>)[name] = copy(part);
    }
  }
  if (parts.lens) {
    const own = target.lens
      ? automaticLens(target.lens)
      : { builtIn: edit.parts.lens.builtIn, profile: lensProfileOf(edit.parts.lens) };
    applied.parts.lens = withLensChoice(applied.parts.lens, {
      builtIn: own.builtIn,
      profile: lensProfileOf(parts.lens) ?? own.profile,
    });
  }
  const profile = applied.parts.cameraProfile.name as CameraProfileName | null;
  if (profile && target.cameraProfiles && !target.cameraProfiles.includes(profile)) {
    applied.parts.cameraProfile.name = null;
  }
  return applied;
};
