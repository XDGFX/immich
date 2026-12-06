import { describe, expect, it } from 'vitest';
import { isChanged, isOldProcess, isUnedited, newEdit, PART_SCHEMAS, updatedProcess } from './edit.js';

describe('isUnedited', () => {
  it('is true only while every part is at its default', () => {
    const edit = newEdit({ id: 'e', name: 'Camera original' });
    expect(isUnedited(edit)).toBe(true);
    edit.parts.cameraProfile.name = 'Adobe Standard';
    expect(isUnedited(edit)).toBe(false);
  });

  it('compares a curve by its points: a straight curve of its own is still unedited, a bent one is not', () => {
    const edit = newEdit({ id: 'e', name: 'n' });
    edit.parts.light.curveRgb = [
      [0, 0],
      [255, 255],
    ];
    expect(isUnedited(edit)).toBe(true);
    expect(isChanged('light', 'curveRgb', edit.parts.light.curveRgb)).toBe(false);

    edit.parts.light.curveRgb = [
      [0, 0],
      [128, 140],
      [255, 255],
    ];
    expect(isUnedited(edit)).toBe(false);
    expect(isChanged('light', 'curveRgb', edit.parts.light.curveRgb)).toBe(true);
  });
});

describe('newEdit', () => {
  it('gives every edit curves of its own, so changing one never changes another or the default', () => {
    const first = newEdit({ id: 'a', name: 'n' });
    const second = newEdit({ id: 'b', name: 'n' });

    first.parts.light.curveRgb[0][1] = 40;
    first.parts.light.curveRed.push([255, 255]);

    expect(second.parts.light.curveRgb).toEqual(PART_SCHEMAS.light.curveRgb.default);
    expect(newEdit({ id: 'c', name: 'n' }).parts.light).toEqual(second.parts.light);
  });
});

describe('process versions', () => {
  // A synthetic process version 2: only 1 exists, and the helpers take the current one as given.
  const CURRENT = 2;

  it('marks an edit made on an earlier process version as old', () => {
    const edit = newEdit({ id: 'e', name: 'n' });
    edit.processVersion = 1;
    expect(isOldProcess(edit, CURRENT)).toBe(true);
    expect(isOldProcess({ processVersion: CURRENT }, CURRENT)).toBe(false);
  });

  it('updates into a new edit and leaves the old one as it was', () => {
    const old = newEdit({ id: 'old', name: 'Portra 400 · 4 Dec 2026' });
    old.processVersion = 1;
    old.parts.light.exposure = 0.5;

    const updated = updatedProcess(old, { id: 'new', current: CURRENT });

    expect(updated).toEqual({ ...old, id: 'new', processVersion: CURRENT });
    expect(old.processVersion).toBe(1);
    updated.parts.light.exposure = 1;
    expect(old.parts.light.exposure).toBe(0.5);
  });
});
