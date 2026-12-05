// Immich fork: the one place the browser engine is given one of Adobe's camera profiles. The bundle
// takes them from API version 3 (engine/request/README.md); the exact call is the engine's, so a
// change to it is made here and nowhere else. The profile itself comes from the server, which asks
// immich-render: nothing in the app or the bundle holds Adobe's files.
import type { Engine } from '#lib/engine/engine.ts';

/** Whether this bundle can render a camera profile at all. */
export const supportsCameraProfiles = (engine: Engine) =>
  engine.ENGINE_API_VERSION >= 3 && typeof engine.setCameraProfile === 'function';

/** Gives an opened original one of Adobe's camera profiles, so a request naming it renders. */
export const giveCameraProfile = async (engine: Engine, image: unknown, name: string, profile: ArrayBuffer) => {
  await engine.setCameraProfile!(image, name, new Uint8Array(profile));
};
