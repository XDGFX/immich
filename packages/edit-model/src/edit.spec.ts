import { describe, expect, it } from 'vitest';
import { isOldProcess, isUnedited, newEdit, updatedProcess } from './edit.js';

describe('isUnedited', () => {
  it('is true only while every part is at its default', () => {
    const edit = newEdit({ id: 'e', name: 'Camera original' });
    expect(isUnedited(edit)).toBe(true);
    edit.parts.cameraProfile.name = 'Adobe Standard';
    expect(isUnedited(edit)).toBe(false);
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
