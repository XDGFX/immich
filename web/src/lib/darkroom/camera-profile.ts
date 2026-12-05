// Immich fork: which camera profile the preview renders. An edit keeps the profile it wants; when
// that profile cannot be rendered here, the preview shows Camera default and says why, never
// silently. The server's render follows the same rule and records its own fallback.

/** Why the preview shows Camera default in place of the edit's profile. */
export type ProfileFallbackReason =
  /** immich-render has no such profile for this original: no profiles folder, or none for its camera. */
  | 'unavailable'
  /** immich-render could not be asked which profiles there are. */
  | 'unreachable'
  /** The browser engine bundle cannot render camera profiles (API version 2). */
  | 'engine'
  /** The profile could not be fetched or given to the engine. */
  | 'failed';

export type PreviewProfile = { render: string | null; fallback: ProfileFallbackReason | null };

/**
The profile to render with. `available` is what immich-render lists for the original (null while
it could not be asked); `engine` is whether the bundle renders profiles, undefined while the
engine is still loading or missing (the preview then shows Immich's own image, which has none).
*/
export const previewProfile = (
  wanted: string | null,
  { available, engine, failed = false }: { available: readonly string[] | null; engine?: boolean; failed?: boolean },
): PreviewProfile => {
  if (wanted === null) {
    return { render: null, fallback: null };
  }
  if (available === null) {
    return { render: null, fallback: 'unreachable' };
  }
  if (!available.includes(wanted)) {
    return { render: null, fallback: 'unavailable' };
  }
  if (engine === false) {
    return { render: null, fallback: 'engine' };
  }
  if (failed) {
    return { render: null, fallback: 'failed' };
  }
  return { render: wanted, fallback: null };
};
