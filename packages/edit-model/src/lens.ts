// Lens corrections (engine/request/README.md, "Version 4: geometry"). The engine never chooses or
// replaces a lens profile: the app does, before it sends, and says so. This is that choice, once,
// for the browser and the server: the automatic choice of a new edit, the fallback when an edit's
// Adobe profile is not in the profiles folder, and the request's `lens` object.

import type { LensPart } from './edit.js';

/** One of Adobe's lens profiles: any of its file's name and MD5 finds it; the rest is for showing it. */
export type AdobeLensProfile = {
  source: 'adobe';
  name: string | null;
  file: string | null;
  digest: string | null;
  maker: string | null;
  model: string | null;
};
/** A Lensfun lens, by Lensfun's own spelling of its maker and model. */
export type LensfunLensProfile = { source: 'lensfun'; maker: string; model: string };
export type LensProfile = AdobeLensProfile | LensfunLensProfile;

export type OriginalAdobeLens = {
  name: string;
  file: string;
  digest: string;
  maker: string;
  model: string;
  matches: boolean;
};
export type OriginalLensfunLens = { maker: string; model: string; matches: boolean };

/** What immich-render says of an original's lens (`GET /original`'s `lens`). */
export type OriginalLens = {
  /** The lens as the original records it; null when it records none. */
  make: string | null;
  model: string | null;
  focalLength: number | null;
  aperture: number | null;
  distance: number | null;
  /** The original's own correction data: a Panasonic RW2's, a DNG's, or none. */
  builtIn: { kind: 'rw2-distortion' | 'dng-warp' | null; chromaticAberration: boolean; vignetting: boolean };
  /** Every Adobe lens profile in the profiles folder, those for this lens first; [] with no folder. */
  adobe: OriginalAdobeLens[];
  /** The Lensfun lenses that match this camera and lens. */
  lensfun: OriginalLensfunLens[];
};

const string = (value: unknown) => (typeof value === 'string' && value !== '' ? value : null);
const finite = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : null);
const records = (value: unknown) =>
  Array.isArray(value)
    ? value.filter((item): item is Record<string, unknown> => typeof item === 'object' && item !== null)
    : [];

/**
 * immich-render's `lens` as an OriginalLens, or null when it sent none (an older container). A
 * profile or lens without the fields that find it is left out rather than offered and refused.
 */
export const readOriginalLens = (value: unknown): OriginalLens | null => {
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  const lens = value as Record<string, unknown>;
  const builtIn = (typeof lens.builtIn === 'object' && lens.builtIn !== null ? lens.builtIn : {}) as Record<
    string,
    unknown
  >;
  return {
    make: string(lens.make),
    model: string(lens.model),
    focalLength: finite(lens.focalLength),
    aperture: finite(lens.aperture),
    distance: finite(lens.distance),
    builtIn: {
      kind: builtIn.kind === 'rw2-distortion' || builtIn.kind === 'dng-warp' ? builtIn.kind : null,
      chromaticAberration: builtIn.chromaticAberration === true,
      vignetting: builtIn.vignetting === true,
    },
    adobe: records(lens.adobe).flatMap((profile) => {
      const file = string(profile.file);
      const digest = string(profile.digest);
      return file === null || digest === null
        ? []
        : [
            {
              name: string(profile.name) ?? file,
              file,
              digest,
              maker: string(profile.maker) ?? '',
              model: string(profile.model) ?? '',
              matches: profile.matches === true,
            },
          ];
    }),
    lensfun: records(lens.lensfun).flatMap((item) => {
      const maker = string(item.maker);
      const model = string(item.model);
      return maker === null || model === null ? [] : [{ maker, model, matches: item.matches === true }];
    }),
  };
};

/** How a photograph's lens is corrected: its own data, or a profile in its place. */
export type LensChoice = { builtIn: boolean; profile: LensProfile | null };

/** What the automatic choice came to, for a flag to say. */
export type LensChoiceKind = 'built-in' | 'adobe' | 'lensfun' | 'none';

/** An Adobe profile an edit keeps that the profiles folder does not have, and what corrects instead. */
export type LensFallback = { profile: string; used: LensChoiceKind; usedName: string | null };

export const lensProfileOf = (part: LensPart): LensProfile | null => {
  if (part.profileSource === 'adobe' && (part.profileFile !== null || part.profileDigest !== null)) {
    return {
      source: 'adobe',
      name: part.profileName,
      file: part.profileFile,
      digest: part.profileDigest,
      maker: part.profileMaker,
      model: part.profileModel,
    };
  }
  if (part.profileSource === 'lensfun' && part.profileMaker !== null && part.profileModel !== null) {
    return { source: 'lensfun', maker: part.profileMaker, model: part.profileModel };
  }
  return null;
};

/** The lens part with another profile, or none. Everything else in it is kept. */
export const withLensProfile = (part: LensPart, profile: LensProfile | null): LensPart => ({
  ...part,
  profileSource: profile?.source ?? null,
  profileName: profile?.source === 'adobe' ? profile.name : null,
  profileFile: profile?.source === 'adobe' ? profile.file : null,
  profileDigest: profile?.source === 'adobe' ? profile.digest : null,
  profileMaker: profile?.maker ?? null,
  profileModel: profile?.model ?? null,
});

export const withLensChoice = (part: LensPart, { builtIn, profile }: LensChoice): LensPart => ({
  ...withLensProfile(part, profile),
  builtIn,
});

const adobeProfile = ({ name, file, digest, maker, model }: OriginalAdobeLens): AdobeLensProfile => ({
  source: 'adobe',
  name,
  file,
  digest,
  maker,
  model,
});

/** The folder's profile an edit's Adobe profile names: by digest first, then by file name. */
export const findAdobeLens = (
  original: Pick<OriginalLens, 'adobe'>,
  { file, digest }: Pick<AdobeLensProfile, 'file' | 'digest'>,
): OriginalAdobeLens | undefined =>
  (digest === null
    ? undefined
    : original.adobe.find((profile) => profile.digest.toLowerCase() === digest.toLowerCase())) ??
  (file === null ? undefined : original.adobe.find((profile) => profile.file === file));

/** A lens whose name gives a focal range ("12-60mm") is a zoom. */
const isZoom = (model: string) => /\d+(?:\.\d+)?\s*-\s*\d+(?:\.\d+)?\s*mm/i.test(model);

/**
 * Whether Lensfun can correct this original with a lens of its own: a zoom's correction depends on
 * the focal length it was shot at, so the engine refuses one for an original that records none.
 */
export const lensfunUsable = (original: Pick<OriginalLens, 'focalLength'>, lens: { model: string }) =>
  original.focalLength !== null || !isZoom(lens.model);

/**
 * A new edit's lens: the original's built-in correction, else an Adobe lens profile for its lens,
 * else Lensfun's. With no profiles folder there are no Adobe profiles, so it is built-in, then
 * Lensfun. Built-in correction is always applied: only a profile picked by hand replaces it.
 */
export const automaticLens = (original: OriginalLens | null): LensChoice => {
  if (!original) {
    return { builtIn: false, profile: null };
  }
  if (original.builtIn.kind !== null) {
    return { builtIn: true, profile: null };
  }
  const adobe = original.adobe.find((profile) => profile.matches);
  if (adobe) {
    return { builtIn: false, profile: adobeProfile(adobe) };
  }
  const lensfun = original.lensfun.find((lens) => lens.matches && lensfunUsable(original, lens));
  return {
    builtIn: false,
    profile: lensfun ? { source: 'lensfun', maker: lensfun.maker, model: lensfun.model } : null,
  };
};

const sameProfile = (a: LensProfile | null, b: LensProfile | null) =>
  JSON.stringify(a && requestProfile(a)) === JSON.stringify(b && requestProfile(b));

/**
 * Whether the part's profile was picked by hand for this original: it is not the one the automatic
 * choice makes. With `original` unknown, any profile counts as picked and none as not.
 */
export const lensPickedByHand = (part: LensPart, original: OriginalLens | null) => {
  const profile = lensProfileOf(part);
  return original ? !sameProfile(profile, automaticLens(original).profile) : profile !== null;
};

/**
 * The part without what was chosen for its own photograph: its built-in correction, and a profile
 * that was not picked by hand. What a preset keeps of a lens part, a preset being of no photograph.
 */
export const lensSetByHand = (part: LensPart, original: OriginalLens | null): LensPart =>
  withLensChoice(part, { builtIn: false, profile: lensPickedByHand(part, original) ? lensProfileOf(part) : null });

/**
 * A lens part carried onto another photograph (sync, a preset): the switch, the scales and the
 * manual values go across, and so does a profile picked by hand. Built-in correction and a profile
 * chosen for the first photograph's lens never do: the automatic choice is made again for `to`.
 * `from` is the first photograph's lens, or null when the part is no photograph's (a preset, already
 * through `lensSetByHand`) or its lens is unknown.
 */
export const carryLens = (part: LensPart, from: OriginalLens | null, to: OriginalLens | null): LensPart => {
  const own = automaticLens(to);
  return withLensChoice(part, {
    builtIn: own.builtIn,
    profile: lensPickedByHand(part, from) ? lensProfileOf(part) : own.profile,
  });
};

/**
 * Why nothing corrects an original's lens by itself, for the Lens panel to say: Lensfun has the
 * lens but the photograph records no focal length for a zoom, or nothing matches the lens at all.
 * Null when something corrects it, or the original records no lens.
 */
export const uncorrectedLens = (original: OriginalLens | null): 'no-focal-length' | 'no-profile' | null => {
  if (!original || original.model === null) {
    return null;
  }
  const { builtIn, profile } = automaticLens(original);
  if (builtIn || profile) {
    return null;
  }
  return original.lensfun.some((lens) => lens.matches) ? 'no-focal-length' : 'no-profile';
};

export const lensChoiceKind = ({ builtIn, profile }: LensChoice): LensChoiceKind =>
  profile ? profile.source : builtIn ? 'built-in' : 'none';

const profileLabel = (profile: LensProfile) =>
  profile.source === 'adobe'
    ? (profile.name ?? profile.file ?? profile.digest ?? '')
    : `${profile.maker} ${profile.model}`;

/** Whether the part's profile corrects: one is set and Enable Profile Corrections is on. */
export const lensProfileInUse = (part: LensPart) => part.enabled && lensProfileOf(part) !== null;

/**
 * The lens part to render for this original, and the fallback made if any. An Adobe profile in use
 * that the profiles folder lacks is replaced by the automatic choice, and the caller flags it
 * approximated; one found there takes the folder's file name and digest. A profile for another lens
 * is kept as it is. Built-in correction is never asked of an original without the data.
 * `original` is null when immich-render could not be asked: the part is then rendered as recorded.
 */
export const lensToRender = (
  part: LensPart,
  original: OriginalLens | null,
): { lens: LensPart; fallback: LensFallback | null } => {
  if (!original) {
    return { lens: part, fallback: null };
  }
  const builtIn = part.builtIn && original.builtIn.kind !== null;
  const profile = lensProfileOf(part);
  if (profile?.source !== 'adobe' || !part.enabled) {
    return { lens: { ...part, builtIn }, fallback: null };
  }
  const found = findAdobeLens(original, profile);
  if (found) {
    return { lens: { ...withLensProfile(part, adobeProfile(found)), builtIn }, fallback: null };
  }
  const choice = automaticLens(original);
  return {
    lens: withLensChoice(part, choice),
    fallback: {
      profile: profileLabel(profile),
      used: lensChoiceKind(choice),
      usedName: choice.profile ? profileLabel(choice.profile) : null,
    },
  };
};

type RequestLensProfile =
  { source: 'adobe'; file?: string; digest?: string } | { source: 'lensfun'; maker: string; model: string };

/** The engine request's `lens` group. */
export type RequestLens = {
  enabled: boolean;
  builtIn: boolean;
  profile: RequestLensProfile | null;
  distortionScale: number;
  vignettingScale: number;
  chromaticAberrationScale: number;
  manualDistortion: number;
  vignetteAmount: number;
  vignetteMidpoint: number;
};

const requestProfile = (profile: LensProfile): RequestLensProfile =>
  profile.source === 'adobe'
    ? {
        source: 'adobe',
        ...(profile.file === null ? {} : { file: profile.file }),
        ...(profile.digest === null ? {} : { digest: profile.digest }),
      }
    : { source: 'lensfun', maker: profile.maker, model: profile.model };

/**
 * The lens part as the request's `lens` group. A profile in use replaces built-in correction, which
 * the engine refuses to be sent together; a profile switched off is recorded in the edit only, so
 * the host is never asked to find a file it would not use.
 */
export const toRequestLens = (part: LensPart): RequestLens => {
  const profile = lensProfileInUse(part) ? lensProfileOf(part) : null;
  return {
    enabled: part.enabled,
    builtIn: part.builtIn && profile === null,
    profile: profile ? requestProfile(profile) : null,
    distortionScale: part.distortionScale,
    vignettingScale: part.vignettingScale,
    chromaticAberrationScale: part.chromaticAberrationScale,
    manualDistortion: part.manualDistortion,
    vignetteAmount: part.vignetteAmount,
    vignetteMidpoint: part.vignetteMidpoint,
  };
};

/** A lens part to render in place of one a host refused, and what to record of it. */
export type LensRefusalStep = {
  lens: LensPart;
  /** `profile` is the lens profile that was asked for, or null when it was the original's own data. */
  fallback: { profile: string | null; used: LensChoiceKind; usedName: string | null };
};

/**
 * What to render, in turn, when a host has refused a lens correction (`lens-unavailable`): the
 * profile as the host's folder names it, then the automatic choice for the original, then the
 * original's own data alone, then no correction, each only if it asks the host for something else
 * than what it has refused already. The last always renders: the manual sliders need nothing of the
 * host. `original` is null when the host could not be asked.
 */
export const lensRefusalSteps = (part: LensPart, original: OriginalLens | null): LensRefusalStep[] => {
  const inUse = lensProfileInUse(part) ? lensProfileOf(part) : null;
  const ownData = part.builtIn && (original === null || original.builtIn.kind !== null);
  const candidates = [
    ...(original && inUse ? [lensToRender(part, original).lens] : []),
    ...(original ? [withLensChoice(part, automaticLens(original))] : []),
    { ...part, enabled: false, builtIn: ownData },
    { ...part, enabled: false, builtIn: false },
  ];
  const asked = (lens: LensPart) => {
    const { builtIn, profile } = toRequestLens(lens);
    return JSON.stringify({ builtIn, profile });
  };
  const refused = new Set([asked(part)]);
  const steps: LensRefusalStep[] = [];
  for (const lens of candidates) {
    if (refused.has(asked(lens))) {
      continue;
    }
    refused.add(asked(lens));
    const sent = toRequestLens(lens);
    const profile = sent.profile ? lensProfileOf(lens) : null;
    steps.push({
      lens,
      fallback: {
        profile: inUse ? profileLabel(inUse) : null,
        used: lensChoiceKind({ builtIn: sent.builtIn, profile }),
        usedName: profile ? profileLabel(profile) : null,
      },
    });
  }
  return steps;
};

/** Whether a `lens` group corrects anything: one that does not is left out of the request. */
export const lensCorrects = ({ builtIn, profile, manualDistortion, vignetteAmount }: RequestLens) =>
  builtIn || profile !== null || manualDistortion !== 0 || vignetteAmount !== 0;
