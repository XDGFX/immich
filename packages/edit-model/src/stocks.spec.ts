import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error the generator is plain JavaScript
import { readStocks } from '../scripts/stocks.mjs';
import { MEDIA, STOCKS } from './stocks.js';

describe('the film catalogue', () => {
  it("matches the engine's film profiles (regenerate with node scripts/stocks.mjs)", () => {
    expect(Object.values(STOCKS)).toEqual(readStocks());
  });

  it('takes the maker and kind from a profile', () => {
    const { id, name, maker, kind } = STOCKS.portra400;
    expect({ id, name, maker, kind }).toEqual({
      id: 'portra400',
      name: 'Portra 400',
      maker: 'Kodak',
      kind: 'colour-negative',
    });
    expect([STOCKS.velvia50.kind, STOCKS.trix400.kind]).toEqual(['slide', 'black-and-white']);
  });

  it("names Fotufilm's print papers in its own order", () => {
    const swift = readFileSync(
      new URL('../../../engine/fotufilm/Sources/FotufilmCore/PrintPaper.swift', import.meta.url),
      'utf8',
    );
    const cases = [...swift.matchAll(/^ {4}case (\w+)(?: = "([a-z0-9-]+)")?$/gm)].map(([, name, id]) => id ?? name);
    expect(Object.keys(MEDIA)).toEqual(cases);
  });

  it('offers a film the stops it develops at within two, at single precision as the engine holds them', () => {
    expect(STOCKS.doublex5222.pushStops).toEqual([-2, -1, 0, 2]);
    expect(STOCKS.fp4plus125.pushStops).toEqual([Math.fround(-1.3333), 0, Math.fround(0.6667)]);
    expect(STOCKS.aerochrome1443.pushStops).toEqual([0]);
  });

  it('offers a negative every paper but the positive ones, a slide those, and an instant print its own', () => {
    expect(STOCKS.portra400.media).toEqual(Object.keys(MEDIA).filter((id) => !id.startsWith('ilfochrome')));
    expect(STOCKS.velvia50.media).toEqual(['screen', 'ilfochrome-cps-1k', 'ilfochrome-clm-1k']);
    expect(STOCKS.instaxmini.media).toEqual(['screen']);
  });

  it('prints a film on the paper it was made for, else Ektacolor Edge, else the first it offers', () => {
    expect([STOCKS.vision250d, STOCKS.eterna500, STOCKS.portra400, STOCKS.velvia50].map((s) => s.ownMedium)).toEqual([
      'vision-2383',
      'eterna-cp',
      'ektacolor-edge',
      'screen',
    ]);
  });
});
