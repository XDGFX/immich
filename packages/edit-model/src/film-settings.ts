// The film settings each film offers (stocks.ts), and an edit's film moved onto another stock.
import type { FilmPart } from './edit.js';
import { STOCKS } from './stocks.js';

/** Which of the choices that differ between films this one offers; null is no film. */
export const offers = (stock: string | null) => {
  const film = stock === null ? undefined : STOCKS[stock];
  return {
    push: (film?.pushStops.length ?? 0) > 1,
    bleach: film?.kind === 'colour-negative',
    colourGrain: film !== undefined && film.kind !== 'black-and-white',
    medium: (film?.media.length ?? 0) > 1,
  };
};

/**
 * The film part on another stock, with what the new film does not offer put back to its default:
 * a push it does not develop at, bleach on a film that is not a colour negative, and a paper it
 * does not print on. The engine would render those as the defaults anyway, but the panel should
 * show what renders. No film keeps the settings, for the next film chosen.
 */
export const onStock = (film: FilmPart, stock: string | null): FilmPart => {
  const next = STOCKS[stock ?? ''];
  if (!next) {
    return { ...film, stock };
  }
  return {
    ...film,
    stock,
    push: next.pushStops.includes(film.push) ? film.push : 0,
    bleach: next.kind === 'colour-negative' ? film.bleach : 'off',
    medium: film.medium !== null && next.media.includes(film.medium) ? film.medium : null,
  };
};
