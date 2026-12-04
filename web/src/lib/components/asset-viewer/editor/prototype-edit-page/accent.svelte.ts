// PROTOTYPE, throwaway (XDGFX/immich#17): try the black Gallery with different highlight colours.
// Picked from the swatches bottom right, or ?accent=; kept in the URL so a reload keeps it.
import { replaceState } from '$app/navigation';
import { page } from '$app/state';

export const ACCENTS = {
  cream: { label: 'Cream', colour: '#e6d3b3' },
  white: { label: 'None (white)', colour: '#f2f2f2' },
  safelight: { label: 'Safelight red', colour: '#e0533d' },
  amber: { label: 'Amber', colour: '#f0a43a' },
  blue: { label: 'Blue', colour: '#5b9cf0' },
} as const;
export type Accent = keyof typeof ACCENTS;

const initial = typeof window === 'undefined' ? null : new URL(window.location.href).searchParams.get('accent');
export const accentUi = $state<{ accent: Accent }>({
  accent: initial && initial in ACCENTS ? (initial as Accent) : 'cream',
});

export function setAccent(accent: Accent) {
  accentUi.accent = accent;
  const url = new URL(window.location.href);
  url.searchParams.set('accent', accent);
  replaceState(url, page.state);
}
