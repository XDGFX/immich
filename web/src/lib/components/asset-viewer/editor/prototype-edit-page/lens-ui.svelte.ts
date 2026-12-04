// PROTOTYPE, throwaway (XDGFX/immich#26): which lens drawing and placement the editor shows, from
// the pill bottom right or ?lensdraw= / ?lensstrip= / ?lens=. Kept in the URL so a reload keeps it.
import { replaceState } from '$app/navigation';
import { page } from '$app/state';
import type { Detail } from './lens-icons.ts';

export const LENS_DRAW: Record<Detail, string> = {
  outline: 'Outline',
  engraved: 'Engraved',
  drawing: 'Drawing',
};
export const LENS_STRIP = {
  corner: 'On frames',
  changes: 'At changes',
  off: 'Not in strip',
} as const;
export type LensStrip = keyof typeof LENS_STRIP;

const params = typeof window === 'undefined' ? null : new URL(window.location.href).searchParams;
const draw = params?.get('lensdraw');
const strip = params?.get('lensstrip');

export const lensUi = $state<{ detail: Detail; strip: LensStrip; lens: string | null; lineup: boolean }>({
  detail: draw && draw in LENS_DRAW ? (draw as Detail) : 'engraved',
  strip: strip && strip in LENS_STRIP ? (strip as LensStrip) : 'changes',
  lens: params?.get('lens') ?? null,
  lineup: params?.has('lineup') ?? false,
});

export function setLensUi(patch: Partial<typeof lensUi>) {
  Object.assign(lensUi, patch);
  const url = new URL(window.location.href);
  url.searchParams.set('lensdraw', lensUi.detail);
  url.searchParams.set('lensstrip', lensUi.strip);
  if (lensUi.lens) url.searchParams.set('lens', lensUi.lens);
  if (lensUi.lineup) url.searchParams.set('lineup', '');
  else url.searchParams.delete('lineup');
  replaceState(url, page.state);
}
