import { describe, expect, it } from 'vitest';
import { newEdit, PART_NAMES } from './edit.js';
import { defaultSyncLeaves, FILM_LEAVES, SYNC_LEAVES, SYNC_TREE, SYNC_UNTICKED, syncMerge } from './sync.js';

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

  it('copies the crop only when it is ticked', () => {
    expect(syncMerge(source(), target(), defaultSyncLeaves(), { id: 'new' }).parts.crop).toEqual(target().parts.crop);
    expect(syncMerge(source(), target(), ['crop'], { id: 'new' }).parts.crop).toEqual(source().parts.crop);
  });

  it('copies nothing for masks while the edit has no masks part', () => {
    expect(syncMerge(source(), target(), ['masks'], { id: 'new' }).parts).toEqual(target().parts);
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

  it("takes the source's process version, whose look is copied", () => {
    const from = source();
    from.processVersion = 2;
    expect(syncMerge(from, target(), ['light'], { id: 'new' }).processVersion).toBe(2);
  });
});
