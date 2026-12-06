import type { Step } from '#lib/darkroom/darkroom.svelte.ts';
import { appliedPresetName, defaultPresetFor, presetSections, presetStep } from '#lib/darkroom/presets.ts';
import type { VersionEntry } from '#lib/darkroom/versions.ts';
import { PRESET_GROUPS, STOCKS, newEdit, presetPartsFrom, type Edit, type PresetParts } from '@immich/edit-model';

const stockOfKind = (kind: string) => Object.values(STOCKS).find((stock) => stock.kind === kind)!.id;

const whole = (stock: string | null): PresetParts => {
  const edit = newEdit({ id: 'e', name: '' });
  edit.parts.film.stock = stock;
  return presetPartsFrom(edit);
};

const preset = (name: string, parts: PresetParts, isDefault = false) => ({ name, parts, isDefault });

describe('presetSections', () => {
  it('groups by film kind in the panel order, partial presets last, names in order within a group', () => {
    const presets = [
      preset('Zed', { light: newEdit({ id: 'e', name: '' }).parts.light }),
      preset('Mono b', whole(stockOfKind('black-and-white'))),
      preset('Plain', whole(null)),
      preset('Mono a', whole(stockOfKind('black-and-white'))),
      preset('Neg', whole(stockOfKind('colour-negative'))),
    ];
    const sections = presetSections(presets);
    expect(sections.map(({ group, presets }) => [group, presets.map((item) => item.name)])).toEqual([
      ['colour-negative', ['Neg']],
      ['black-and-white', ['Mono a', 'Mono b']],
      ['no-film', ['Plain']],
      ['partial', ['Zed']],
    ]);
    expect(PRESET_GROUPS.at(-1)).toBe('partial');
  });
});

describe('defaultPresetFor', () => {
  const presets = [preset('A', whole(null)), preset('B', whole(null), true)];
  const original: VersionEntry = { kind: 'original', key: 'original' };
  const saved: VersionEntry = { kind: 'saved', key: 'saved:a', edit: newEdit({ id: 'a', name: 'a' }), current: true };

  it('is the default preset for an original with no edit of any kind', () => {
    expect(defaultPresetFor([original], presets)?.name).toBe('B');
  });

  it('is none once the original has a saved edit or a Lightroom edit', () => {
    expect(defaultPresetFor([original, saved], presets)).toBeUndefined();
    const lightroom = { kind: 'lightroom', key: 'lightroom:x.xmp' } as VersionEntry;
    expect(defaultPresetFor([original, lightroom], presets)).toBeUndefined();
  });

  it('is none without a default preset', () => {
    expect(defaultPresetFor([original], [presets[0]])).toBeUndefined();
  });
});

describe('appliedPresetName', () => {
  const edit: Edit = newEdit({ id: 'e', name: '' });
  const step = (kind: Step['kind'], name?: string) =>
    ({ kind, label: name ? presetStep(name) : { key: 'darkroom_step_slider' }, before: edit, after: edit }) as Step;

  it('is the last preset applied', () => {
    expect(appliedPresetName([step('preset', 'One'), step('slider'), step('preset', 'Two'), step('slider')])).toBe(
      'Two',
    );
  });

  it('is none before any preset, or once another version is picked after it', () => {
    expect(appliedPresetName([step('slider')])).toBeUndefined();
    expect(appliedPresetName([step('preset', 'One'), step('version')])).toBeUndefined();
  });

  it('names the default preset too', () => {
    const label = presetStep('Dawn', { isDefault: true });
    expect(label.key).toBe('darkroom_step_preset_default');
    expect(appliedPresetName([{ kind: 'preset', label, before: edit, after: edit }])).toBe('Dawn');
  });
});
