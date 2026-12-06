// Immich fork: the one place the browser engine's lens exports are called: API version 5's
// `setLensProfile`, `lensfunMakers` and `lensfunLenses` (engine/request/README.md, "Version 4:
// geometry"). A change to those calls is made here and nowhere else. An Adobe lens profile comes
// from the server, which asks immich-render: nothing in the app or the bundle holds Adobe's files.
// Lensfun's catalogue is the bundle's own.
import type { Engine } from '#lib/engine/engine.ts';

/** Whether this bundle takes lens profiles at all. */
export const supportsLensProfiles = (engine: Engine) => typeof engine.setLensProfile === 'function';

/** Gives an opened original one of Adobe's lens profiles, so a request naming it renders. */
export const giveLensProfile = async (
  engine: Engine,
  image: unknown,
  profile: { file: string | null; digest: string | null },
  blob: ArrayBuffer,
) => {
  await engine.setLensProfile?.(
    image,
    {
      source: 'adobe',
      ...(profile.file === null ? {} : { file: profile.file }),
      ...(profile.digest === null ? {} : { digest: profile.digest }),
    },
    new Uint8Array(blob),
  );
};

/** Lensfun's makers, in Lensfun's own spelling, for the Make menu; none from a bundle without the catalogue. */
export const lensfunMakers = async (engine: Engine): Promise<string[]> =>
  ((await engine.lensfunMakers?.()) ?? []).map(({ maker }) => maker);

/** One maker's Lensfun lenses, for the Model menu, in Lensfun's own spelling. */
export const lensfunLenses = async (engine: Engine, maker: string): Promise<{ maker: string; model: string }[]> =>
  ((await engine.lensfunLenses?.(maker)) ?? []).map(({ maker, model }) => ({ maker, model }));

/** The bundle's refusal of a lens correction (`LensError`, code `lens-unavailable` or `lens-invalid`). */
export const isLensError = (error: unknown) => error instanceof Error && error.name === 'LensError';
