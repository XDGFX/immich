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
    const flags = importCrop(settings({ HasCrop: 'True', CropLeft: '0.4', CropRight: '0.4' }), parts);

    expect(parts.crop).toEqual(defaultParts().crop);
    expect(flags.every((flag) => flag.kind === 'dropped' && flag.reason.code === 'crop-empty')).toBe(true);
  });

  it('keeps corners given right to left: they are two opposite corners, not edges', () => {
    const parts = defaultParts();
    importCrop(settings({ HasCrop: 'True', CropLeft: '0.7', CropRight: '0.3', CropAngle: '12' }), parts);

    expect(parts.crop).toMatchObject({ left: 0.7, right: 0.3, angle: 12 });
  });

  it('flags nothing for a sidecar with no crop settings', () => {
    expect(importCrop(settings({ Exposure2012: '0.5' }), defaultParts())).toEqual([]);
  });
});

describe("Lightroom's crop on a turned original", () => {
  // Lightroom's corners are of the image in the sensor's orientation. Where the sensor point (0.1, 0.2)
  // shows in the photograph for each common EXIF orientation, worked by hand (immich-raw's
  // `sensorToUpright` has the same table): 6 turns it a quarter clockwise, 3 a half, 8 three quarters.
  const SHOWN: Record<number, [number, number]> = {
    1: [0.1, 0.2],
    3: [0.9, 0.8],
    6: [0.8, 0.1],
    8: [0.2, 0.9],
  };
  const crop = {
    HasCrop: 'True',
    CropLeft: '0.1',
    CropTop: '0.2',
    CropRight: '0.6',
    CropBottom: '0.9',
    CropAngle: '4',
  };

  it('lands on the same content for each orientation, with no turns of its own', () => {
    for (const [orientation, [x, y]] of Object.entries(SHOWN)) {
      const parts = defaultParts();
      importCrop({ ...settings(crop), orientation: Number(orientation) }, parts, Number(orientation));

      expect(parts.crop.left, orientation).toBeCloseTo(x, 12);
      expect(parts.crop.top, orientation).toBeCloseTo(y, 12);
      expect(parts.crop).toMatchObject({ angle: 4, quarterTurns: 0, mirror: false });
    }
  });

  it('reverses the angle on a mirrored original', () => {
    const parts = defaultParts();
    importCrop({ ...settings(crop), orientation: 2 }, parts, 2);

    expect(parts.crop.left).toBeCloseTo(0.9, 12);
    expect(parts.crop.right).toBeCloseTo(0.4, 12);
    expect(parts.crop.angle).toBe(-4);
  });

  it('takes turns made in Lightroom as the crop part’s own', () => {
    // immich-raw's worked example: the camera wrote orientation 1, Lightroom shows it as 6.
    const turnedInLightroom = defaultParts();
    const flags = importCrop({ ...settings({}), orientation: 6 }, turnedInLightroom, 1);
    expect(turnedInLightroom.crop).toMatchObject({ quarterTurns: 1, mirror: false });
    expect(flags).toEqual([{ setting: 'tiff:Orientation', kind: 'exact', reason: { code: 'crop', limitedTo: null } }]);

    const halfMore = defaultParts();
    importCrop({ ...settings({}), orientation: 8 }, halfMore, 6);
    expect(halfMore.crop).toMatchObject({ quarterTurns: 2, mirror: false });

    const { parts } = importLightroom(
      { ...settings({ HasSettings: 'True' }), orientation: 6 },
      { raw: true, asShotWhite: null, cameraOrientation: 1 },
    );
    expect(parts.crop.quarterTurns).toBe(1);
  });

  it("takes Lightroom's orientation as the camera's when the original's is unknown", () => {
    const parts = defaultParts();
    importCrop({ ...settings(crop), orientation: 6 }, parts, null);

    expect(parts.crop).toMatchObject({ quarterTurns: 0, mirror: false });
    expect(parts.crop.left).toBeCloseTo(SHOWN[6][0], 12);
  });

  it("reads Lightroom's tiff:Orientation beside crs:, outside the digest's settings", () => {
    const packet = (form: 'attribute' | 'element') =>
      `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">` +
      `<rdf:Description xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/" xmlns:tiff="http://ns.adobe.com/tiff/1.0/"` +
      (form === 'attribute'
        ? ` tiff:Orientation="6" crs:HasCrop="False"/>`
        : ` crs:HasCrop="False"><tiff:Orientation>6</tiff:Orientation></rdf:Description>`) +
      `</rdf:RDF></x:xmpmeta>`;

    for (const form of ['attribute', 'element'] as const) {
      const parsed = parseCrs(packet(form))!;
      expect(parsed.orientation, form).toBe(6);
      expect(parsed.values, form).toEqual({ HasCrop: 'False' });
    }
  });
});
