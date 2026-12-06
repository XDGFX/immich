import { countByKind, filmSections, withStock } from '#lib/darkroom/film-browser.ts';
import { newEdit, type Stock } from '@immich/edit-model';

const stocks: Stock[] = [
  { id: 'b2', name: 'Bright 200', maker: 'Brightway', kind: 'colour-negative' },
  { id: 'b100', name: 'Bright 100', maker: 'Brightway', kind: 'slide' },
  { id: 'a400', name: 'Grain 400', maker: 'Acme Film', kind: 'black-and-white' },
  { id: 'a50', name: 'Clear 50', maker: 'Acme Film', kind: 'slide' },
  { id: 'x', name: 'Odd One', maker: null, kind: 'slide' },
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

  it('takes the stock away for no film', () => {
    const edit = withStock(newEdit({ id: 'e', name: '' }), 'b2');
    expect(withStock(edit, null).parts.film.stock).toBeNull();
  });
});
