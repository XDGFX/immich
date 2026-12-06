import { describe, expect, it } from 'vitest';
import { newEdit } from './edit.js';
import { applyPreset, isPartialPreset, presetGroup, presetPartsFrom } from './preset.js';
import { STOCKS } from './stocks.js';

const stockOfKind = (kind: string) => Object.values(STOCKS).find((stock) => stock.kind === kind)!.id;

describe('presets', () => {
  it('copies the chosen parts of an edit, and only those', () => {
    const edit = newEdit({ id: 'e', name: 'n' });
    edit.parts.light.exposure = 1;
    const parts = presetPartsFrom(edit, ['light']);
    expect(Object.keys(parts)).toEqual(['light']);
    edit.parts.light.exposure = 2;
    expect(parts.light!.exposure).toBe(1);
    expect(isPartialPreset(parts)).toBe(true);
    expect(isPartialPreset(presetPartsFrom(edit))).toBe(false);
  });

  it("groups whole presets by their film's kind, and partial ones last", () => {
    const edit = newEdit({ id: 'e', name: 'n' });
    for (const kind of ['colour-negative', 'slide', 'black-and-white'] as const) {
      edit.parts.film.stock = stockOfKind(kind);
      expect(presetGroup(presetPartsFrom(edit))).toBe(kind);
    }
    edit.parts.film.enabled = false;
    expect(presetGroup(presetPartsFrom(edit))).toBe('no-film');
    expect(presetGroup(presetPartsFrom(edit, ['film', 'light']))).toBe('partial');
  });

  it('applies by copying: the preset set, the rest of the edit kept, nothing linked', () => {
    const edit = newEdit({ id: 'e', name: 'n' });
    edit.parts.colour.saturation = 40;
    const parts = presetPartsFrom(newEdit({ id: 'p', name: 'p' }), ['light']);
    parts.light!.exposure = 0.7;

    const applied = applyPreset(edit, parts, { cameraProfiles: null });
    expect(applied.parts.light.exposure).toBe(0.7);
    expect(applied.parts.colour.saturation).toBe(40);
    expect(applied.id).toBe(edit.id);

    parts.light!.exposure = -2;
    expect(applied.parts.light.exposure).toBe(0.7);
  });

  it('resolves a camera profile the original cannot be rendered with to Camera default', () => {
    const preset = newEdit({ id: 'p', name: 'p' });
    preset.parts.cameraProfile.name = 'Adobe Standard';
    const parts = presetPartsFrom(preset, ['cameraProfile']);
    const edit = newEdit({ id: 'e', name: 'n' });

    expect(applyPreset(edit, parts, { cameraProfiles: ['Adobe Standard'] }).parts.cameraProfile.name).toBe(
      'Adobe Standard',
    );
    expect(applyPreset(edit, parts, { cameraProfiles: [] }).parts.cameraProfile.name).toBeNull();
    expect(applyPreset(edit, parts, { cameraProfiles: null }).parts.cameraProfile.name).toBe('Adobe Standard');
  });
});
