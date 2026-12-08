// Immich fork: the film browser's stocks, narrowed by kind and search and grouped under their makers.
import { STOCKS, onStock, type Edit, type FilmKind, type Stock } from '@immich/edit-model';

export const FILM_KIND_FILTERS = ['all', 'colour-negative', 'slide', 'black-and-white'] as const;
export type FilmKindFilter = (typeof FILM_KIND_FILTERS)[number];

/** A maker's heading and its stocks; a stock without a maker is under null, last. */
export type MakerSection = { maker: string | null; stocks: Stock[] };

const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });

/** Every word of the search appears in the stock's maker or name, in any case. */
const matches = (stock: Stock, query: string) => {
  const haystack = `${stock.maker ?? ''} ${stock.name}`.toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => haystack.includes(word));
};

export const filmSections = (
  query: string,
  kind: FilmKindFilter,
  stocks: Stock[] = Object.values(STOCKS),
): MakerSection[] => {
  const shown = stocks.filter((stock) => (kind === 'all' || stock.kind === kind) && matches(stock, query));
  const makers = [...new Set(shown.map((stock) => stock.maker))].sort((a, b) =>
    a === null ? 1 : b === null ? -1 : byName(a, b),
  );
  return makers.map((maker) => ({
    maker,
    stocks: shown.filter((stock) => stock.maker === maker).sort((a, b) => byName(a.name, b.name)),
  }));
};

export const countByKind = (stocks: Stock[] = Object.values(STOCKS)): Record<FilmKindFilter, number> => {
  const count = (kind: FilmKind) => stocks.filter((stock) => stock.kind === kind).length;
  return {
    all: stocks.length,
    'colour-negative': count('colour-negative'),
    slide: count('slide'),
    'black-and-white': count('black-and-white'),
  };
};

/**
The edit with another stock, the Film panel turned on to show it, and what the film does not
offer put back (onStock); null is no film.
*/
export const withStock = (edit: Edit, stock: string | null): Edit => {
  // JSON, not structuredClone: the darkroom's edit is a reactive proxy, which cannot be cloned.
  // eslint-disable-next-line unicorn/prefer-structured-clone
  const next = JSON.parse(JSON.stringify(edit)) as Edit;
  next.parts.film = onStock(next.parts.film, stock);
  if (stock) {
    next.parts.film.enabled = true;
  }
  return next;
};

/** A film as the Stock menu lists it: maker and name, unless the name already starts with the maker. */
export const menuLabel = ({ maker, name }: Pick<Stock, 'maker' | 'name'>) =>
  maker && !name.toLowerCase().startsWith(maker.toLowerCase()) ? `${maker} ${name}` : name;
