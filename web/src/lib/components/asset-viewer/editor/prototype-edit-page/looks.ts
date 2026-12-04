// PROTOTYPE, throwaway (XDGFX/immich#17): which look each ?variant= key shows.
export type StudioLook = 'print' | 'instrument' | 'gallery' | 'gallery-neutral' | 'resolve';

/** Round 3: D print, E instrument, F gallery. Round 4: G gallery on neutral grey, R Resolve. Add P for the phone. */
export const LOOKS: Record<string, StudioLook> = {
  D: 'print',
  E: 'instrument',
  F: 'gallery',
  G: 'gallery-neutral',
  R: 'resolve',
};
