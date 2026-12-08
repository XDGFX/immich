import { describe, expect, it } from 'vitest';
import { newEdit, PART_NAMES, type Edit, type LensPart } from './edit.js';
import { automaticLens, withLensChoice, withLensProfile, type OriginalLens } from './lens.js';
import { newMask, type Mask } from './masks.js';
import {
  defaultSyncLeaves,
  FILM_LEAVES,
  SYNC_LEAVES,
  SYNC_TREE,
  SYNC_UNTICKED,
  syncMerge,
  type SyncPhoto,
} from './sync.js';

const source = () => {
  const edit = newEdit({ id: 'source', name: 'Source' });
  edit.parts.film.stock = 'acros100';
  edit.parts.film.strength = 150;
  edit.parts.film.grain = 40;
  edit.parts.film.halation = 1.5;
  edit.parts.light.exposure = 1;
  edit.parts.colour.saturation = -30;
  edit.parts.crop.left = 0.1;
  edit.parts.crop.angle = 3;
  edit.processVersion = 1;
  return edit;
};

const target = () => {
  const edit = newEdit({ id: 'target', name: 'Target' });
  edit.parts.film.enabled = false;
  edit.parts.film.stock = 'portra400';
  edit.parts.light.exposure = -0.5;
  edit.parts.light.contrast = 20;
  edit.parts.grade.shadowsWarmth = 15;
  edit.parts.crop.top = 0.2;
  edit.importedFrom = 'crs-0123456789abcdef';
  return edit;
};

describe('the sync checklist', () => {
  it('lists every part of the edit once, the film by its fields, then masks and crop', () => {
    const keys = SYNC_TREE.map((node) => node.key);
    expect(keys.slice(-2)).toEqual(['masks', 'crop']);
    expect(SYNC_TREE[0].leaves).toEqual(FILM_LEAVES);
    for (const name of PART_NAMES) {
      expect(keys.filter((key) => key === name)).toHaveLength(1);
    }
    expect(new Set(SYNC_LEAVES).size).toBe(SYNC_LEAVES.length);
  });

  it('starts with everything ticked except the parts that rarely carry over', () => {
    const ticked = defaultSyncLeaves();
    for (const leaf of SYNC_UNTICKED) {
      expect(ticked).not.toContain(leaf);
    }
    expect(ticked).toHaveLength(SYNC_LEAVES.length - SYNC_UNTICKED.length);
  });
});

describe('syncMerge', () => {
  it('replaces the ticked parts and keeps every other part of the target', () => {
    const merged = syncMerge(source(), target(), ['light'], { id: 'new' });
    expect(merged.parts.light).toEqual(source().parts.light);
    expect(merged.parts.film).toEqual(target().parts.film);
    expect(merged.parts.grade).toEqual(target().parts.grade);
    expect(merged.parts.crop).toEqual(target().parts.crop);
  });

  it('copies only the film fields ticked, the stock carrying the film switch', () => {
    const merged = syncMerge(source(), target(), ['film.stock', 'film.halation'], { id: 'new' });
    expect(merged.parts.film).toEqual({
      ...target().parts.film,
      enabled: true,
      stock: 'acros100',
      halation: 1.5,
    });
  });

  it('copies every film field with all the film leaves ticked', () => {
    const film = source();
    Object.assign(film.parts.film, {
      push: 1,
      bleach: 'half',
      expired: 4,
      grainModel: 'film',
      grainMottle: 'heavy',
      grainSize: 150,
      colourGrain: 30,
      medium: 'endura-premier',
    });
    expect(syncMerge(film, target(), [...FILM_LEAVES], { id: 'new' }).parts.film).toEqual(film.parts.film);
  });

  it('copies the print paper with the stock, whose paper it is', () => {
    const film = source();
    film.parts.film.medium = 'endura-premier';
    expect(syncMerge(film, target(), ['film.stock'], { id: 'new' }).parts.film.medium).toBe('endura-premier');
    expect(syncMerge(film, target(), ['film.development', 'film.grain'], { id: 'new' }).parts.film.medium).toBeNull();
  });

  it('copies development apart from the grain, and the grain with its character', () => {
    const film = source();
    Object.assign(film.parts.film, { push: 2, expired: 6, grainModel: 'film', grainSize: 200 });
    const development = syncMerge(film, target(), ['film.development'], { id: 'new' }).parts.film;
    expect(development).toEqual({ ...target().parts.film, push: 2, expired: 6 });
    const grain = syncMerge(film, target(), ['film.grain'], { id: 'new' }).parts.film;
    expect(grain).toEqual({ ...target().parts.film, grain: 40, grainModel: 'film', grainSize: 200 });
  });

  it('copies the crop only when it is ticked', () => {
    expect(syncMerge(source(), target(), defaultSyncLeaves(), { id: 'new' }).parts.crop).toEqual(target().parts.crop);
    expect(syncMerge(source(), target(), ['crop'], { id: 'new' }).parts.crop).toEqual(source().parts.crop);
  });

  describe('masks', () => {
    const SIZE = { width: 3000, height: 2000 };
    const photo = (size = SIZE) => ({ lens: null, size });
    const masked = () => {
      const edit = newEdit({ id: 'source', name: 'Source' });
      const sky: Mask = {
        ...newMask({ id: 'sky', name: 'Sky' }),
        comps: [{ id: 'c1', op: 'add', invert: false, kind: 'linear', a: { x: 0.25, y: 0.5 }, b: { x: 0.75, y: 0.5 } }],
      };
      edit.parts.masks = [sky];
      return edit;
    };
    /** The target shows the right half of its photograph. */
    const rightHalf = () => {
      const edit = newEdit({ id: 'target', name: 'Target' });
      edit.parts.crop.left = 0.5;
      return edit;
    };

    it('are not copied unless ticked', () => {
      expect(syncMerge(masked(), rightHalf(), defaultSyncLeaves(), { id: 'new' }).parts.masks).toEqual([]);
    });

    it("land at the same place in the target's frame, whatever its crop", () => {
      const photos = { source: photo(), target: photo() };

      const [sky] = syncMerge(masked(), rightHalf(), ['masks'], { id: 'new', photos }).parts.masks;

      // A quarter and three quarters of the way across the frame, which is the photograph's right half.
      expect(sky.comps[0]).toMatchObject({ a: { x: 0.625, y: 0.5 }, b: { x: 0.875, y: 0.5 } });
    });

    it("take the frame the target has after the merge: the source's crop, when that is ticked too", () => {
      const photos = { source: photo(), target: photo() };

      const merged = syncMerge(masked(), rightHalf(), ['masks', 'crop'], { id: 'new', photos });

      expect(merged.parts.crop).toEqual(masked().parts.crop);
      expect(merged.parts.masks).toEqual(masked().parts.masks);
    });

    it('share nothing with the source', () => {
      const from = masked();
      const merged = syncMerge(from, rightHalf(), ['masks'], { id: 'new' });

      merged.parts.masks[0].comps[0].invert = true;

      expect(from.parts.masks[0].comps[0].invert).toBe(false);
    });
  });

  describe('the lens', () => {
    const lensOf = (model: string, lens: Partial<OriginalLens> = {}): OriginalLens => ({
      make: 'Example',
      model,
      focalLength: 35,
      aperture: 4,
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
    /** Both profiles are in the folder; each lens has its own. */
    const folder = (own: typeof WIDE) => [WIDE, LONG].map((item) => ({ ...item, matches: item === own }));
    const wide = { lens: lensOf(WIDE.model, { adobe: folder(WIDE) }), size: null };
    const long = { lens: lensOf(LONG.model, { adobe: folder(LONG) }), size: null };
    /** A photograph with its own correction data, which needs no profile. */
    const corrected = {
      lens: lensOf('EXAMPLE 12-60mm', {
        builtIn: { kind: 'rw2-distortion', chromaticAberration: false, vignetting: false },
        adobe: folder(WIDE),
      }),
      size: null,
    };
    const shotWide = (set: (lens: LensPart) => LensPart = (lens) => lens) => {
      const edit = newEdit({ id: 'source', name: 'Source' });
      edit.parts.lens = set({ ...withLensChoice(edit.parts.lens, automaticLens(wide.lens)), distortionScale: 60 });
      return edit;
    };
    const synced = (from: Edit, to: SyncPhoto) =>
      syncMerge(from, newEdit({ id: 'target', name: 'Target' }), ['lens'], {
        id: 'new',
        photos: { source: wide, target: to },
      }).parts.lens;

    it("is chosen again for each target's own lens, with what was set by hand carried across", () => {
      const source = shotWide();
      expect(source.parts.lens.profileFile).toBe(WIDE.file);

      expect(synced(source, long)).toMatchObject({ profileFile: LONG.file, builtIn: false, distortionScale: 60 });
      expect(synced(source, corrected)).toMatchObject({ profileFile: null, builtIn: true, distortionScale: 60 });
    });

    it('keeps a profile picked by hand on every target', () => {
      const picked = shotWide((lens) => withLensProfile(lens, { source: 'adobe', ...LONG }));

      expect(synced(picked, wide).profileFile).toBe(LONG.file);
      expect(synced(picked, corrected)).toMatchObject({ profileFile: LONG.file, builtIn: true });
    });

    it("never gives a target the source's built-in correction", () => {
      const source = newEdit({ id: 'source', name: 'Source' });
      source.parts.lens = withLensChoice(source.parts.lens, automaticLens(corrected.lens));
      const merged = syncMerge(source, newEdit({ id: 'target', name: 'Target' }), ['lens'], {
        id: 'new',
        photos: { source: corrected, target: long },
      });

      expect(merged.parts.lens).toMatchObject({ builtIn: false, profileFile: LONG.file });
    });
  });

  it('makes a new edit with its own id, keeping the target and source as they were', () => {
    const from = source();
    const onto = target();
    const merged = syncMerge(from, onto, ['light', 'film.stock'], { id: 'new', name: 'Acros 100 II · 6 Dec 2026' });
    expect(merged).toMatchObject({ id: 'new', name: 'Acros 100 II · 6 Dec 2026', importedFrom: onto.importedFrom });
    merged.parts.light.exposure = 3;
    expect(from.parts.light.exposure).toBe(1);
    expect(onto).toEqual(target());
  });

  it("keeps the target's process version: nobody chose to change it", () => {
    const from = source();
    from.processVersion = 2;
    expect(syncMerge(from, target(), ['light'], { id: 'new' }).processVersion).toBe(target().processVersion);
  });
});
