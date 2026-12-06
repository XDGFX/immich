import { describe, expect, it } from 'vitest';
import { newEdit, PART_NAMES } from './edit.js';
import { automaticLens, withLensChoice, type OriginalLens } from './lens.js';
import { newMask } from './masks.js';
import { applyPreset, isPartialPreset, onlyPresetParts, presetGroup, presetPartsFrom } from './preset.js';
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

  describe('what belongs to one photograph', () => {
    const lensOf = (lens: Partial<OriginalLens>): OriginalLens => ({
      make: 'Example',
      model: 'EXAMPLE 24mm F2.8',
      focalLength: 24,
      aperture: 2.8,
      distance: null,
      builtIn: { kind: null, chromaticAberration: false, vignetting: false },
      adobe: [],
      lensfun: [],
      ...lens,
    });
    const profile = (name: string, digest: string) => ({
      name: `Adobe (${name})`,
      file: `${name}.lcp`,
      digest,
      maker: 'Example',
      model: name,
    });
    const WIDE = profile('EXAMPLE 24mm F2.8', 'a'.repeat(32));
    const LONG = profile('EXAMPLE 85mm F1.8', 'b'.repeat(32));
    const wide = lensOf({ adobe: [{ ...WIDE, matches: true }] });
    const long = lensOf({ model: LONG.model, adobe: [{ ...LONG, matches: true }] });

    it('is never in a preset: a whole edit is saved without its crop and its masks', () => {
      const edit = newEdit({ id: 'e', name: 'n' });
      edit.parts.crop.left = 0.3;
      edit.parts.masks = [newMask({ id: 'm', name: 'Sky' })];

      const parts = presetPartsFrom(edit);

      expect(Object.keys(parts).toSorted()).toEqual(PART_NAMES.filter((name) => name !== 'crop').toSorted());
      expect(isPartialPreset(parts)).toBe(false);
      expect(onlyPresetParts(edit.parts)).toEqual(presetPartsFrom(edit, undefined, { lens: null }));
    });

    it('is kept when a preset is applied, even one that holds a crop', () => {
      const edit = newEdit({ id: 'e', name: 'n' });
      edit.parts.crop.top = 0.2;
      edit.parts.masks = [newMask({ id: 'm', name: 'Sky' })];
      const preset = newEdit({ id: 'p', name: 'p' });
      preset.parts.crop.left = 0.3;

      const applied = applyPreset(edit, preset.parts, { cameraProfiles: null });

      expect(applied.parts.crop).toEqual(edit.parts.crop);
      expect(applied.parts.masks).toEqual(edit.parts.masks);
    });

    it('saves no lens profile that was chosen for the photograph, and chooses again where it is applied', () => {
      const edit = newEdit({ id: 'e', name: 'n' });
      edit.parts.lens = { ...withLensChoice(edit.parts.lens, automaticLens(wide)), vignettingScale: 40 };

      const parts = presetPartsFrom(edit, ['lens'], { lens: wide });
      expect(parts.lens).toMatchObject({ profileFile: null, builtIn: false, vignettingScale: 40 });

      const onLong = applyPreset(newEdit({ id: 't', name: 'n' }), parts, { cameraProfiles: null, lens: long });
      expect(onLong.parts.lens).toMatchObject({ profileFile: LONG.file, vignettingScale: 40 });
    });

    it('saves a lens profile picked by hand, and applies it to any photograph', () => {
      const edit = newEdit({ id: 'e', name: 'n' });
      edit.parts.lens = withLensChoice(edit.parts.lens, { builtIn: false, profile: { source: 'adobe', ...LONG } });

      const parts = presetPartsFrom(edit, ['lens'], { lens: wide });
      const applied = applyPreset(newEdit({ id: 't', name: 'n' }), parts, { cameraProfiles: null, lens: wide });

      expect(applied.parts.lens.profileFile).toBe(LONG.file);
    });

    it("keeps the edit's own lens choice when the photograph's lens is unknown", () => {
      const edit = newEdit({ id: 't', name: 'n' });
      edit.parts.lens = withLensChoice(edit.parts.lens, automaticLens(long));
      const preset = newEdit({ id: 'p', name: 'p' });
      preset.parts.lens.distortionScale = 70;

      const applied = applyPreset(edit, presetPartsFrom(preset, ['lens']), { cameraProfiles: null });

      expect(applied.parts.lens).toMatchObject({ profileFile: LONG.file, distortionScale: 70 });
    });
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
