import { countByKind, filmSections, menuLabel, withStock } from '#lib/darkroom/film-browser.ts';
import { newEdit, type Stock } from '@immich/edit-model';

const stock = (id: string, name: string, maker: string | null, kind: Stock['kind']): Stock => ({
  id,
  name,
  maker,
  kind,
  pushStops: [0],
  media: ['screen'],
  ownMedium: 'screen',
});

const stocks: Stock[] = [
  stock('b2', 'Bright 200', 'Brightway', 'colour-negative'),
  stock('b100', 'Bright 100', 'Brightway', 'slide'),
  stock('a400', 'Grain 400', 'Acme Film', 'black-and-white'),
  stock('a50', 'Clear 50', 'Acme Film', 'slide'),
  stock('x', 'Odd One', null, 'slide'),
];

const ids = (sections: ReturnType<typeof filmSections>) =>
  sections.map(({ maker, stocks }) => [maker, stocks.map((stock) => stock.id)]);

describe('filmSections', () => {
  it('groups by maker in order, a stock without a maker last, stocks by name with numbers in order', () => {
    expect(ids(filmSections('', 'all', stocks))).toEqual([
      ['Acme Film', ['a50', 'a400']],
      ['Brightway', ['b100', 'b2']],
      [null, ['x']],
    ]);
  });

  it('keeps only the kind chosen, dropping makers left empty', () => {
    expect(ids(filmSections('', 'colour-negative', stocks))).toEqual([['Brightway', ['b2']]]);
  });

  it('matches every word of the search against the maker and name, in any case', () => {
    expect(ids(filmSections('acme', 'all', stocks))).toEqual([['Acme Film', ['a50', 'a400']]]);
    expect(ids(filmSections('BRIGHT 2', 'all', stocks))).toEqual([['Brightway', ['b2']]]);
    expect(filmSections('acme bright', 'all', stocks)).toEqual([]);
  });

  it('applies kind and search together', () => {
    expect(ids(filmSections('bright', 'slide', stocks))).toEqual([['Brightway', ['b100']]]);
  });
});

describe('countByKind', () => {
  it('counts every stock and each kind', () => {
    expect(countByKind(stocks)).toEqual({ all: 5, 'colour-negative': 1, slide: 3, 'black-and-white': 1 });
  });
});

describe('withStock', () => {
  it('sets the stock and turns the Film panel on, leaving the edit it was given alone', () => {
    const edit = newEdit({ id: 'e', name: '' });
    edit.parts.film.enabled = false;
    const next = withStock(edit, 'b2');
    expect(next.parts.film).toMatchObject({ stock: 'b2', enabled: true });
    expect(edit.parts.film).toMatchObject({ stock: null, enabled: false });
  });

  it("puts back what the new film does not offer: Portra's push 2 on Acros, and its paper on Velvia", () => {
    const edit = newEdit({ id: 'e', name: '' });
    Object.assign(edit.parts.film, { stock: 'portra400', push: 2, medium: 'lab-scan' });
    expect(withStock(edit, 'acros100').parts.film).toMatchObject({ push: 0, medium: 'lab-scan' });
    expect(withStock(edit, 'ektar100').parts.film).toMatchObject({ push: 2, medium: 'lab-scan' });
    expect(withStock(edit, 'velvia50').parts.film.medium).toBeNull();
  });

  it('takes the stock away for no film', () => {
    const edit = withStock(newEdit({ id: 'e', name: '' }), 'b2');
    expect(withStock(edit, null).parts.film.stock).toBeNull();
  });
});

describe('menuLabel', () => {
  it("puts the maker before a film's name only when the name does not start with it", () => {
    expect(menuLabel(stock('c', 'CineStill 400D', 'CineStill', 'colour-negative'))).toBe('CineStill 400D');
    expect(menuLabel(stock('p', 'Portra 400', 'Kodak', 'colour-negative'))).toBe('Kodak Portra 400');
    expect(menuLabel(stock('x', 'Odd One', null, 'slide'))).toBe('Odd One');
  });
});
