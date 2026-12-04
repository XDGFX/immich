// PROTOTYPE, throwaway (XDGFX/immich#17): which look each ?variant= key shows.
export type StudioLook = 'print' | 'instrument' | 'gallery' | 'gallery-black' | 'resolve';

/** Round 3: D print, E instrument, F gallery. Round 5: G gallery on true black (R, Resolve, retired). Add P for the phone. */
export const LOOKS: Record<string, StudioLook> = {
  D: 'print',
  E: 'instrument',
  F: 'gallery',
  G: 'gallery-black',
  R: 'resolve',
};
