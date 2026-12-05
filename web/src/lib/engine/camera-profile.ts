// Immich fork: the one place the browser engine is given one of Adobe's camera profiles: API version
// 3's `setCameraProfile(image, name, blob)` (engine/request/README.md, "The browser bundle"). A change
// to that call is made here and nowhere else. The profile itself comes from the server, which asks
// immich-render: nothing in the app or the bundle holds Adobe's files.
import type { Engine } from '#lib/engine/engine.ts';

/** Whether this bundle can render a camera profile at all. */
export const supportsCameraProfiles = (engine: Engine) => typeof engine.setCameraProfile === 'function';

/** Gives an opened original one of Adobe's camera profiles, so a request naming it renders. */
export const giveCameraProfile = async (engine: Engine, image: unknown, name: string, profile: ArrayBuffer) => {
  await engine.setCameraProfile(image, name, new Uint8Array(profile));
};

/** The bundle's refusal of a profile (`CameraProfileError`, code `profile-unavailable` or `profile-invalid`). */
export const isCameraProfileError = (error: unknown) => error instanceof Error && error.name === 'CameraProfileError';
