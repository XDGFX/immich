// Presets: named, reusable edits or parts of one, tied to no original. Applying one copies its
// settings into an edit; nothing links them afterwards.
import { PART_NAMES, type CameraProfileName, type Edit, type PartName, type Parts } from './edit.js';
import { STOCKS, type FilmKind } from './stocks.js';

const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** The parts a preset sets; a part it leaves out is kept from the edit it is applied to. */
export type PresetParts = Partial<Parts>;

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

/** A preset made from an edit: the chosen parts, copied. */
export const presetPartsFrom = (edit: Pick<Edit, 'parts'>, names: Iterable<PartName> = PART_NAMES): PresetParts =>
  Object.fromEntries([...new Set(names)].map((name) => [name, copy(edit.parts[name])])) as PresetParts;

/** A preset that leaves some part of the edit alone. */
export const isPartialPreset = (parts: PresetParts) => PART_NAMES.some((name) => parts[name] === undefined);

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
};

/**
 * The edit with the preset's parts copied in, its adaptive values resolved against the original.
 * White balance and tone are stored relative to the original (6504 K is as shot, exposure is a
 * change in stops), so they adapt by themselves; a camera profile the original cannot be rendered
 * with becomes Camera default, as a new edit of that original would be.
 */
export const applyPreset = (edit: Edit, parts: PresetParts, target: PresetTarget): Edit => {
  const applied = copy(edit);
  for (const name of PART_NAMES) {
    const part = parts[name];
    if (part !== undefined) {
      (applied.parts as Record<string, unknown>)[name] = copy(part);
    }
  }
  const profile = applied.parts.cameraProfile.name as CameraProfileName | null;
  if (profile && target.cameraProfiles && !target.cameraProfiles.includes(profile)) {
    applied.parts.cameraProfile.name = null;
  }
  return applied;
};
