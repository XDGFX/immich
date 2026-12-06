import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { defaultParts } from '../edit.js';
import { importCrop } from './crop.js';
import { parseCrs, type CrsSettings } from './crs.js';
import { importLightroom, type ImportFlag } from './import.js';

const fixture = (name: string) =>
  parseCrs(readFileSync(new URL(`../fixtures/lightroom/${name}.xmp`, import.meta.url), 'utf8')) as CrsSettings;

const settings = (values: Record<string, string>): CrsSettings => ({ values, lists: {}, structs: {} });

const byName = (flags: ImportFlag[]) => Object.fromEntries(flags.map((flag) => [flag.setting, flag]));

describe("Lightroom's crop", () => {
  it('copies the edges and angle across, each exact, from a sidecar', () => {
    const { parts, flags } = importLightroom(fixture('straightened-crop'), { raw: true, asShotWhite: null });

    expect(parts.crop).toEqual({
      top: 0.083117,
      left: 0.041562,
      bottom: 0.902441,
      right: 0.958438,
      angle: -2.84,
      quarterTurns: 0,
      mirror: false,
    });
    const flagged = byName(flags);
    for (const setting of ['HasCrop', 'CropTop', 'CropLeft', 'CropBottom', 'CropRight', 'CropAngle']) {
      expect(flagged[setting], setting).toMatchObject({ kind: 'exact', reason: { code: 'crop', limitedTo: null } });
    }
    for (const setting of ['CropConstrainToWarp', 'CropConstrainToUnitSquare']) {
      expect(flagged[setting], setting).toMatchObject({ kind: 'exact', reason: { code: 'bookkeeping' } });
    }
  });

  it('ignores the edges while HasCrop is off, as Lightroom does', () => {
    const parts = defaultParts();
    const flags = importCrop(settings({ HasCrop: 'False', CropLeft: '0.2', CropAngle: '5' }), parts);

    expect(parts.crop).toEqual(defaultParts().crop);
    expect(byName(flags).CropLeft).toMatchObject({ kind: 'exact', reason: { code: 'crop-off' } });
    expect(byName(flags).CropAngle).toMatchObject({ kind: 'exact', reason: { code: 'crop-off' } });
  });

  it('limits an angle beyond ±45° and says so', () => {
    const parts = defaultParts();
    const flags = importCrop(settings({ HasCrop: 'True', CropAngle: '50' }), parts);

    expect(parts.crop.angle).toBe(45);
    expect(byName(flags).CropAngle).toMatchObject({ kind: 'approximated', reason: { code: 'crop', limitedTo: 45 } });
  });

  it('drops a value that is not a number and keeps that edge whole', () => {
    const parts = defaultParts();
    const flags = importCrop(settings({ HasCrop: 'True', CropLeft: 'wide', CropRight: '0.8' }), parts);

    expect(parts.crop).toMatchObject({ left: 0, right: 0.8 });
    expect(byName(flags).CropLeft).toMatchObject({ kind: 'dropped', reason: { code: 'not-a-number' } });
  });

  it('drops a crop with no area and keeps the whole photograph', () => {
    const parts = defaultParts();
    const flags = importCrop(settings({ HasCrop: 'True', CropLeft: '0.7', CropRight: '0.3' }), parts);

    expect(parts.crop).toEqual(defaultParts().crop);
    expect(flags.every((flag) => flag.kind === 'dropped' && flag.reason.code === 'crop-empty')).toBe(true);
  });

  it('flags nothing for a sidecar with no crop settings', () => {
    expect(importCrop(settings({ Exposure2012: '0.5' }), defaultParts())).toEqual([]);
  });
});
