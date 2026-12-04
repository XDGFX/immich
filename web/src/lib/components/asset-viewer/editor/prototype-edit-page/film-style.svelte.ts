// PROTOTYPE, throwaway (XDGFX/immich#17): which film browser H shows, from the pill bottom right or
// ?films=. Kept in the URL so a reload keeps it.
import { replaceState } from '$app/navigation';
import { page } from '$app/state';

export const FILM_STYLES = {
  edge: 'Edge print',
  signature: 'Signature',
  wordmarks: 'Wordmarks',
} as const;
export type FilmStyle = keyof typeof FILM_STYLES;

const initial = typeof window === 'undefined' ? null : new URL(window.location.href).searchParams.get('films');
export const filmStyleUi = $state<{ style: FilmStyle }>({
  style: initial && initial in FILM_STYLES ? (initial as FilmStyle) : 'edge',
});

export function setFilmStyle(style: FilmStyle) {
  filmStyleUi.style = style;
  const url = new URL(window.location.href);
  url.searchParams.set('films', style);
  replaceState(url, page.state);
}
