import { describe, expect, it } from 'vitest';
import { editName } from './naming.js';

describe('editName', () => {
  const date = new Date(2026, 11, 4, 22, 30);

  it('is the preset name when the edit came from a preset', () => {
    expect(editName({ preset: 'Soft dusk', film: 'Kodak Portra 400', date })).toBe('Soft dusk');
  });

  it('is the film and the date without a preset', () => {
    expect(editName({ film: 'Kodak Portra 400', date })).toBe('Kodak Portra 400 · 4 Dec 2026');
  });

  it('is the date alone with neither', () => {
    expect(editName({ date })).toBe('4 Dec 2026');
  });
});
