// Immich fork: the presets panel's rules. Presets are grouped by their film's kind with partial
// presets last; the default preset is applied to an original opened with no edit of any kind; and an
// edit made from a preset is named after it until another version is picked.
import type { Step, StepLabel } from '#lib/darkroom/darkroom.svelte.ts';
import type { VersionEntry } from '#lib/darkroom/versions.ts';
import {
  PRESET_GROUPS,
  applyPreset,
  presetGroup,
  type Edit,
  type PresetGroup,
  type PresetParts,
  type PresetTarget,
} from '@immich/edit-model';

/** A preset as the API returns it: its parts are the edit model's, typed by the SDK. */
type PresetLike = { name: string; isDefault: boolean; parts: object };

export type PresetSection<P extends PresetLike> = { group: PresetGroup; presets: P[] };

/** The edit with a preset's parts copied in, resolved against what the original offers (null: unknown). */
export const withPreset = (edit: Edit, preset: PresetLike, target: PresetTarget) =>
  applyPreset(edit, preset.parts as PresetParts, target);

export const presetSections = <P extends PresetLike>(presets: P[]): PresetSection<P>[] =>
  PRESET_GROUPS.map((group) => ({
    group,
    presets: presets
      .filter((preset) => presetGroup(preset.parts as PresetParts) === group)
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })),
  })).filter((section) => section.presets.length > 0);

/** The default preset, when the original opens with no saved edit and no Lightroom edit. */
export const defaultPresetFor = <P extends PresetLike>(entries: VersionEntry[], presets: P[]): P | undefined =>
  entries.every((entry) => entry.kind === 'original') ? presets.find((preset) => preset.isDefault) : undefined;

export const presetStep = (name: string, { isDefault = false } = {}): StepLabel => ({
  key: isDefault ? 'darkroom_step_preset_default' : 'darkroom_step_preset',
  values: { name },
});

/** The preset the edit was last made from, which names it when saved; a version picked since starts afresh. */
export const appliedPresetName = (steps: Step[]): string | undefined => {
  // Not toReversed(): Immich's oldest supported browsers lack it.
  for (const step of [...steps].reverse()) {
    if (step.kind === 'version') {
      return undefined;
    }
    if (step.kind === 'preset') {
      return String(step.label.values?.name);
    }
  }
  return undefined;
};
