// Immich fork: the Lens panel's rules. What the Make, Model and Profile menus list for an original,
// what picking from them does to the edit's lens part, and how a new edit takes the automatic
// choice. The edit model owns the choice itself (automaticLens, lensToRender).
import {
  automaticLens,
  defaultPart,
  findAdobeLens,
  isUnedited,
  lensProfileOf,
  lensToRender,
  lensfunUsable,
  toRequestLens,
  withLensChoice,
  withLensProfile,
  type AdobeLensProfile,
  type Edit,
  type LensPart,
  type LensProfile,
  type LensfunLensProfile,
  type OriginalLens,
} from '@immich/edit-model';

export type LensSource = 'adobe' | 'lensfun';
export type LensModel = { maker: string; model: string; sources: LensSource[]; detected: boolean };
/** The Lensfun lenses loaded from the bundle so far, by maker. */
export type LensfunCatalogue = Record<string, { maker: string; model: string }[]>;

export type ProfileChoice =
  | { id: 'built-in'; kind: 'built-in' }
  | { id: 'none'; kind: 'none' }
  /** `available` is false for a profile the edit keeps that the profiles folder does not have. */
  | { id: string; kind: 'adobe'; profile: AdobeLensProfile; available: boolean }
  | { id: string; kind: 'lensfun'; profile: LensfunLensProfile; available: true };

const same = (a: string | null, b: string | null) => a !== null && b !== null && a.toLowerCase() === b.toLowerCase();

/**
A maker by its plain name: Lensfun spells some companies more than one way ("NIKON CORPORATION" and
"Nikon", "Carl Zeiss" and "Zeiss"), and the Make menu lists each company once.
*/
export const plainMaker = (name: string) => {
  const plain = name.trim().replace(/,?\s+(corporation|camera ag|imaging company(,?\s+ltd\.?)?)$/i, '');
  if (/^carl zeiss$/i.test(plain)) {
    return 'Zeiss';
  }
  if (/^schneider-kreuznach$/i.test(plain)) {
    return 'Schneider';
  }
  // A shouted word reads as a name: "NIKON" as "Nikon"; an initialism such as "DJI" stays.
  return plain.replaceAll(/\b[A-Z]{4,}\b/g, (word) => word[0] + word.slice(1).toLowerCase());
};
const sameMaker = (a: string | null, b: string | null) =>
  a !== null && b !== null && same(plainMaker(a), plainMaker(b));
const sameLens = (a: { maker: string | null; model: string | null }, b: { maker: string; model: string }) =>
  sameMaker(a.maker, b.maker) && same(a.model, b.model);

/** Lensfun's spellings of a maker, from the bundle's list of makers. */
export const spellingsOf = (maker: string, lensfunMakers: string[]) =>
  lensfunMakers.filter((name) => sameMaker(name, maker));

const adobeProfile = ({ name, file, digest, maker, model }: OriginalLens['adobe'][number]): AdobeLensProfile => ({
  source: 'adobe',
  name,
  file,
  digest,
  maker,
  model,
});

const adobeId = (profile: Pick<AdobeLensProfile, 'file' | 'digest'>) =>
  `adobe:${(profile.digest ?? profile.file ?? '').toLowerCase()}`;
const lensfunId = (lens: { maker: string; model: string }) => `lensfun:${lens.maker}|${lens.model}`;

/** The id, among profileChoices, of what the lens part has chosen. */
export const chosenProfileId = (part: LensPart, original: OriginalLens | null) => {
  const profile = lensProfileOf(part);
  if (profile?.source === 'adobe') {
    return adobeId((original && findAdobeLens(original, profile)) || profile);
  }
  if (profile?.source === 'lensfun') {
    return lensfunId(profile);
  }
  return part.builtIn ? 'built-in' : 'none';
};

/**
The lens the Make and Model menus show: the chosen profile's, else the first profile or Lensfun
lens for the original's own lens, else none.
*/
export const shownLens = (part: LensPart, original: OriginalLens | null): { maker: string; model: string } | null => {
  const profile = lensProfileOf(part);
  const found = profile?.source === 'adobe' && original ? findAdobeLens(original, profile) : undefined;
  const lens =
    found ?? profile ?? original?.adobe.find((item) => item.matches) ?? original?.lensfun.find((item) => item.matches);
  return lens && lens.maker && lens.model ? { maker: lens.maker, model: lens.model } : null;
};

/** Each maker once, by its plain name, in order. */
const uniqueMakers = (values: string[]) => {
  const seen = new Map<string, string>();
  for (const value of values) {
    const plain = value ? plainMaker(value) : '';
    if (plain && !seen.has(plain.toLowerCase())) {
      seen.set(plain.toLowerCase(), plain);
    }
  }
  return [...seen.values()].sort((a, b) => a.localeCompare(b));
};

/** The Make menu: every maker with a profile in the folder, a Lensfun lens, or the lens shown. */
export const lensMakers = (original: OriginalLens | null, lensfunMakers: string[], shown: { maker: string } | null) =>
  uniqueMakers([
    ...(original?.adobe.map((profile) => profile.maker) ?? []),
    ...(original?.lensfun.map((lens) => lens.maker) ?? []),
    ...lensfunMakers,
    ...(shown ? [shown.maker] : []),
  ]);

/** The Model menu: a maker's lenses, those for the original's own lens first, then by name. */
export const lensModels = (original: OriginalLens | null, maker: string, catalogue: LensfunCatalogue): LensModel[] => {
  const models = new Map<string, LensModel>();
  const add = (lens: { maker: string; model: string }, source: LensSource, detected: boolean) => {
    if (!sameMaker(lens.maker, maker) || !lens.model) {
      return;
    }
    const key = lens.model.toLowerCase();
    const entry = models.get(key) ?? { maker: lens.maker, model: lens.model, sources: [], detected: false };
    if (!entry.sources.includes(source)) {
      entry.sources.push(source);
    }
    entry.detected ||= detected;
    models.set(key, entry);
  };
  for (const profile of original?.adobe ?? []) {
    add(profile, 'adobe', profile.matches);
  }
  for (const lens of original?.lensfun ?? []) {
    add(lens, 'lensfun', lens.matches);
  }
  const loaded = Object.entries(catalogue).flatMap(([name, lenses]) => (sameMaker(name, maker) ? lenses : []));
  for (const lens of loaded) {
    add(lens, 'lensfun', false);
  }
  return [...models.values()].sort((a, b) => Number(b.detected) - Number(a.detected) || a.model.localeCompare(b.model));
};

/**
The Profile menu, in the order a new edit chooses in: "Built-in (from the raw)" for an original
with its own correction data (None for one without), then Adobe's profiles, then Lensfun. It
offers the profiles for the original's own lens and those of the lens the Model menu shows, and
always the profile the edit keeps, even one the profiles folder no longer has.
*/
export const profileChoices = (
  part: LensPart,
  original: OriginalLens | null,
  shown: { maker: string; model: string; sources?: LensSource[] } | null,
): ProfileChoice[] => {
  const kept = lensProfileOf(part);
  const hasBuiltIn = (original?.builtIn.kind ?? null) !== null;
  const choices: ProfileChoice[] = [];
  if (hasBuiltIn || part.builtIn) {
    choices.push({ id: 'built-in', kind: 'built-in' });
  }
  if (!hasBuiltIn || (!part.builtIn && kept === null)) {
    choices.push({ id: 'none', kind: 'none' });
  }

  const adobe = (original?.adobe ?? []).filter((profile) => profile.matches || (shown && sameLens(profile, shown)));
  for (const profile of adobe) {
    choices.push({ id: adobeId(profile), kind: 'adobe', profile: adobeProfile(profile), available: true });
  }
  if (kept?.source === 'adobe' && choices.every((choice) => choice.id !== chosenProfileId(part, original))) {
    const found = original ? findAdobeLens(original, kept) : undefined;
    choices.push({
      id: chosenProfileId(part, original),
      kind: 'adobe',
      profile: found ? adobeProfile(found) : kept,
      available: found !== undefined || original === null,
    });
  }

  // A zoom Lensfun cannot correct for this original (no focal length recorded) is not offered.
  const usable = (lens: { model: string }) => !original || lensfunUsable(original, lens);
  const lensfun: { maker: string; model: string }[] = [
    ...(original?.lensfun ?? []).filter((lens) => lens.matches && usable(lens)),
    ...(shown?.sources?.includes('lensfun') && usable(shown) ? [shown] : []),
    ...(kept?.source === 'lensfun' ? [kept] : []),
  ];
  for (const lens of lensfun) {
    if (choices.every((choice) => choice.id !== lensfunId(lens))) {
      choices.push({
        id: lensfunId(lens),
        kind: 'lensfun',
        profile: { source: 'lensfun', maker: lens.maker, model: lens.model },
        available: true,
      });
    }
  }
  return choices;
};

/**
The lens part after a pick from the Profile menu. A profile picked by hand corrects in place of
built-in data and switches profile corrections on; built-in stays recorded, so switching the
profile off brings it back.
*/
export const pickProfile = (part: LensPart, choice: ProfileChoice, original: OriginalLens | null): LensPart => {
  const hasBuiltIn = (original?.builtIn.kind ?? null) !== null || part.builtIn;
  switch (choice.kind) {
    case 'built-in': {
      return withLensChoice(part, { builtIn: true, profile: null });
    }
    case 'none': {
      return withLensChoice(part, { builtIn: false, profile: null });
    }
    default: {
      return { ...withLensChoice(part, { builtIn: hasBuiltIn, profile: choice.profile }), enabled: true };
    }
  }
};

/** The profile a pick from the Model menu takes: Adobe's for that lens, else Lensfun's. */
export const profileForModel = (original: OriginalLens | null, model: LensModel): LensProfile | null => {
  const adobe = original?.adobe.find((profile) => sameLens(profile, model));
  if (adobe) {
    return adobeProfile(adobe);
  }
  return model.sources.includes('lensfun') && (!original || lensfunUsable(original, model))
    ? { source: 'lensfun', maker: model.maker, model: model.model }
    : null;
};

/**
Which of Lightroom's three scales have something to act on. A Panasonic raw's built-in data
corrects distortion only, a DNG's says what it carries, and Lensfun has no vignetting correction
for a photograph that records no aperture. With no correction in use, none does.
*/
export const lensScalesInUse = (
  part: LensPart,
  original: OriginalLens | null,
): Record<'distortionScale' | 'vignettingScale' | 'chromaticAberrationScale', boolean> => {
  const request = toRequestLens(part);
  if (request.builtIn) {
    return {
      distortionScale: true,
      vignettingScale: original?.builtIn.vignetting ?? true,
      chromaticAberrationScale: original?.builtIn.chromaticAberration ?? true,
    };
  }
  const inUse = request.profile !== null;
  return {
    distortionScale: inUse,
    vignettingScale: inUse && (request.profile?.source !== 'lensfun' || !original || original.aperture !== null),
    chromaticAberrationScale: inUse,
  };
};

/**
The lens part after the panel's switch is flipped. Switching profile corrections on with no profile
chosen takes the automatic one, as Lightroom's default setup does.
*/
export const toggleProfile = (part: LensPart, original: OriginalLens | null): LensPart => {
  if (part.enabled || lensProfileOf(part) !== null) {
    return { ...part, enabled: !part.enabled };
  }
  return { ...withLensProfile(part, automaticLens(original).profile), enabled: true };
};

const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** A new edit's lens part: the automatic choice for this original, everything else at its default. */
export const automaticLensPart = (original: OriginalLens | null): LensPart =>
  withLensChoice(defaultPart('lens'), automaticLens(original));

/**
The edit to save. A new edit that is nothing but the automatic lens choice is Camera original, and
is saved as one, so a revert still shows the original as Immich has it. An Adobe profile the
profiles folder lacks is saved as the choice that was rendered in its place.
*/
export const withLensToSave = (
  edit: Edit,
  { fresh, original }: { fresh: boolean; original: OriginalLens | null },
): Edit => {
  const plain = { ...edit, parts: { ...edit.parts, lens: defaultPart('lens') } };
  if (fresh && isUnedited(plain) && sameJson(edit.parts.lens, automaticLensPart(original))) {
    return plain;
  }
  const { lens, fallback } = lensToRender(edit.parts.lens, original);
  return fallback ? { ...edit, parts: { ...edit.parts, lens } } : edit;
};
