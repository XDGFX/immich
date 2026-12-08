import { describe, expect, it } from 'vitest';
import { defaultPart } from './edit.js';
import { offers, onStock } from './film-settings.js';

const film = (fields: Partial<ReturnType<typeof defaultPart<'film'>>> = {}) => ({ ...defaultPart('film'), ...fields });

describe('onStock', () => {
  it('keeps every setting the new film offers', () => {
    const before = film({ stock: 'gold200', push: 1, bleach: 'half', expired: 5, medium: 'endura-premier' });
    expect(onStock(before, 'portra400')).toEqual({ ...before, stock: 'portra400' });
  });

  it('develops normally at a stop the new film does not develop at, and drops bleach from a film that is not a colour negative', () => {
    const before = film({ stock: 'portra400', push: 2, bleach: 'full' });
    expect(onStock(before, 'acros100')).toMatchObject({ stock: 'acros100', push: 0, bleach: 'off' });
  });

  it("prints on the new film's own paper when it does not offer the one chosen", () => {
    expect(onStock(film({ stock: 'portra400', medium: 'lab-scan' }), 'velvia50').medium).toBeNull();
    expect(onStock(film({ stock: 'velvia50', medium: 'ilfochrome-cps-1k' }), 'instaxmini').medium).toBeNull();
  });

  it('keeps the settings as they are for no film, to come back with one', () => {
    const before = film({ stock: 'portra400', push: 2, medium: 'lab-scan' });
    expect(onStock(before, null)).toEqual({ ...before, stock: null });
  });
});

describe('offers', () => {
  it('offers push only at more than one stop, bleach to a colour negative and colour grain to a colour film', () => {
    expect(offers('aerochrome1443')).toMatchObject({ push: false, bleach: false, colourGrain: true });
    expect(offers('portra400')).toMatchObject({ push: true, bleach: true, colourGrain: true });
    expect(offers('trix400')).toMatchObject({ push: true, bleach: false, colourGrain: false });
  });

  it('offers nothing with no film, and paper only when there is a choice', () => {
    expect(offers(null)).toEqual({ push: false, bleach: false, colourGrain: false, medium: false });
    expect([offers('instaxmini').medium, offers('velvia50').medium]).toEqual([false, true]);
  });
});
