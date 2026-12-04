// PROTOTYPE, throwaway (XDGFX/immich#17): which look each ?variant= key shows.
export type StudioLook = 'print' | 'instrument' | 'gallery' | 'gallery-black' | 'gallery-safelight' | 'resolve';

/** Round 3: D print, E instrument, F gallery. Round 5: G gallery on true black (R, Resolve, retired). Round 6: H safelight. Add P for the phone. */
export const LOOKS: Record<string, StudioLook> = {
  D: 'print',
  E: 'instrument',
  F: 'gallery',
  G: 'gallery-black',
  H: 'gallery-safelight',
  R: 'resolve',
};
