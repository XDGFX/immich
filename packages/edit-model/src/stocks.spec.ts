import { describe, expect, it } from 'vitest';
// @ts-expect-error the generator is plain JavaScript
import { readStocks } from '../scripts/stocks.mjs';
import { STOCKS } from './stocks.js';

describe('the film catalogue', () => {
  it("matches the engine's film profiles (regenerate with node scripts/stocks.mjs)", () => {
    expect(Object.values(STOCKS)).toEqual(readStocks());
  });

  it('takes the maker and kind from a profile', () => {
    expect([STOCKS.portra400, STOCKS.velvia50, STOCKS.trix400]).toEqual([
      { id: 'portra400', name: 'Portra 400', maker: 'Kodak', kind: 'colour-negative' },
      { id: 'velvia50', name: 'Velvia 50', maker: 'Fujifilm', kind: 'slide' },
      { id: 'trix400', name: 'Tri-X 400', maker: 'Kodak', kind: 'black-and-white' },
    ]);
  });
});
