import {
  automaticLensPart,
  chosenProfileId,
  lensMakers,
  lensModels,
  lensScalesInUse,
  pickProfile,
  profileChoices,
  profileForModel,
  shownLens,
  spellingsOf,
  toggleProfile,
  withLensToSave,
} from '#lib/darkroom/lens.ts';
import {
  defaultPart,
  isUnedited,
  lensProfileOf,
  newEdit,
  toRequestLens,
  withLensProfile,
  type AdobeLensProfile,
  type OriginalLens,
} from '@immich/edit-model';

// Invented lenses and profiles, shaped as GET /original lists them.
const ZOOM = {
  name: 'Adobe (EXAMPLE 18-55mm F3.5-5.6 KIT)',
  file: 'EXAMPLE CAM (EXAMPLE 18-55mm F3.5-5.6 KIT) - RAW.lcp',
  digest: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  maker: 'Example',
  model: 'EXAMPLE 18-55mm F3.5-5.6 KIT',
};
const TELE = {
  name: 'Adobe (EXAMPLE 55-200mm F4-5.6 TELE)',
  file: 'EXAMPLE CAM (EXAMPLE 55-200mm F4-5.6 TELE) - RAW.lcp',
  digest: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
  maker: 'Example',
  model: 'EXAMPLE 55-200mm F4-5.6 TELE',
};
const LENSFUN_ZOOM = { maker: 'Example', model: 'Example 18-55mm f/3.5-5.6 Kit' };
const RW2 = { kind: 'rw2-distortion', chromaticAberration: false, vignetting: false } as const;

const original = (lens: Partial<OriginalLens> = {}): OriginalLens => ({
  make: 'Example',
  model: 'EXAMPLE 18-55mm F3.5-5.6 KIT',
  focalLength: 18,
  aperture: 3.5,
  distance: null,
  builtIn: { kind: null, chromaticAberration: false, vignetting: false },
  adobe: [
    { ...ZOOM, matches: true },
    { ...TELE, matches: false },
  ],
  lensfun: [{ ...LENSFUN_ZOOM, matches: true }],
  ...lens,
});
const adobe = (profile: typeof ZOOM): AdobeLensProfile => ({ source: 'adobe', ...profile });
const kinds = (choices: { kind: string }[]) => choices.map((choice) => choice.kind);

describe('profileChoices', () => {
  it('lists built-in correction first for an original that has it, then Adobe, then Lensfun', () => {
    const lens = original({ builtIn: RW2 });
    const part = automaticLensPart(lens);

    expect(kinds(profileChoices(part, lens, shownLens(part, lens)))).toEqual(['built-in', 'adobe', 'lensfun']);
    expect(chosenProfileId(part, lens)).toBe('built-in');
  });

  it('starts with None for an original without built-in data, and never offers built-in for it', () => {
    const part = automaticLensPart(original());

    expect(kinds(profileChoices(part, original(), shownLens(part, original())))).toEqual(['none', 'adobe', 'lensfun']);
  });

  it('offers the profile of the lens picked by hand beside those for the lens detected', () => {
    const part = withLensProfile(defaultPart('lens'), adobe(TELE));
    const choices = profileChoices(part, original(), shownLens(part, original()));

    expect(
      choices.map((choice) => ('profile' in choice && 'name' in choice.profile ? choice.profile.name : choice.kind)),
    ).toEqual(['none', ZOOM.name, TELE.name, 'lensfun']);
    expect(choices.find((choice) => choice.id === chosenProfileId(part, original()))).toMatchObject({
      kind: 'adobe',
      available: true,
    });
  });

  it('keeps showing a profile the profiles folder no longer has, marked unavailable', () => {
    const part = withLensProfile(defaultPart('lens'), adobe(TELE));
    const none = original({ adobe: [] });
    const choices = profileChoices(part, none, shownLens(part, none));

    expect(choices.find((choice) => choice.id === chosenProfileId(part, none))).toMatchObject({
      kind: 'adobe',
      available: false,
    });
  });
});

describe('what the engine cannot correct', () => {
  it("does not offer Lensfun's zoom for a photograph that records no focal length", () => {
    const unrecorded = original({ adobe: [], focalLength: null });
    const part = automaticLensPart(unrecorded);
    const [zoom] = lensModels(unrecorded, 'Example', {});

    expect(kinds(profileChoices(part, unrecorded, shownLens(part, unrecorded)))).toEqual(['none']);
    expect(profileForModel(unrecorded, zoom)).toBeNull();
  });

  it("scales only what the correction in use carries: a Panasonic raw's built-in data has distortion alone", () => {
    const rw2 = original({ builtIn: RW2 });
    const dng = original({ builtIn: { kind: 'dng-warp', chromaticAberration: true, vignetting: false } });

    expect(lensScalesInUse(automaticLensPart(rw2), rw2)).toEqual({
      distortionScale: true,
      vignettingScale: false,
      chromaticAberrationScale: false,
    });
    expect(lensScalesInUse(automaticLensPart(dng), dng)).toMatchObject({
      vignettingScale: false,
      chromaticAberrationScale: true,
    });
  });

  it('has no vignetting to scale from Lensfun without an aperture, all three from a profile, none with nothing in use', () => {
    const lensfun = withLensProfile(defaultPart('lens'), { source: 'lensfun', ...LENSFUN_ZOOM });
    const all = { distortionScale: true, vignettingScale: true, chromaticAberrationScale: true };

    expect(lensScalesInUse(lensfun, original({ aperture: null }))).toEqual({ ...all, vignettingScale: false });
    expect(lensScalesInUse(lensfun, original())).toEqual(all);
    expect(lensScalesInUse(withLensProfile(defaultPart('lens'), adobe(TELE)), original({ aperture: null }))).toEqual(
      all,
    );
    expect(lensScalesInUse({ ...lensfun, enabled: false }, original())).toEqual({
      distortionScale: false,
      vignettingScale: false,
      chromaticAberrationScale: false,
    });
  });
});

describe('the Make and Model menus', () => {
  it("show the chosen profile's lens, and before any is chosen the lens detected", () => {
    expect(shownLens(defaultPart('lens'), original())).toEqual({ maker: ZOOM.maker, model: ZOOM.model });
    expect(shownLens(withLensProfile(defaultPart('lens'), adobe(TELE)), original())).toEqual({
      maker: TELE.maker,
      model: TELE.model,
    });
    expect(shownLens(defaultPart('lens'), original({ adobe: [], lensfun: [] }))).toBeNull();
  });

  it("list a maker's lenses from the profiles folder and Lensfun, the detected lens first", () => {
    const catalogue = { Example: [{ maker: 'Example', model: 'Example 35mm f/1.8' }, LENSFUN_ZOOM] };

    const models = lensModels(original(), 'Example', catalogue);

    expect(models.map((model) => model.detected)).toEqual([true, true, false, false]);
    expect(models).toEqual(
      expect.arrayContaining([
        { maker: 'Example', model: ZOOM.model, sources: ['adobe'], detected: true },
        { maker: 'Example', model: LENSFUN_ZOOM.model, sources: ['lensfun'], detected: true },
        { maker: 'Example', model: 'Example 35mm f/1.8', sources: ['lensfun'], detected: false },
        { maker: 'Example', model: TELE.model, sources: ['adobe'], detected: false },
      ]),
    );
    expect(lensMakers(original(), ['Other', 'example'], null)).toEqual(['Example', 'Other']);
  });

  it("picking a model takes Adobe's profile for it, else Lensfun's", () => {
    const models = lensModels(original(), 'Example', {});
    const zoom = models.find((model) => model.model === ZOOM.model)!;
    const lensfunZoom = models.find((model) => model.model === LENSFUN_ZOOM.model)!;

    expect(profileForModel(original(), zoom)).toEqual(adobe(ZOOM));
    expect(profileForModel(original(), lensfunZoom)).toEqual({ source: 'lensfun', ...LENSFUN_ZOOM });
  });
});

describe('picking a profile', () => {
  it('a profile picked by hand replaces built-in correction, and switching it off brings built-in back', () => {
    const lens = original({ builtIn: RW2 });
    const picked = pickProfile(
      { ...automaticLensPart(lens), enabled: false },
      { id: 'x', kind: 'adobe', profile: adobe(TELE), available: true },
      lens,
    );

    expect(toRequestLens(picked)).toMatchObject({ enabled: true, builtIn: false, profile: { digest: TELE.digest } });
    expect(toRequestLens(toggleProfile(picked, lens))).toMatchObject({ enabled: false, builtIn: true, profile: null });
  });

  it('picking Built-in drops the profile', () => {
    const lens = original({ builtIn: RW2 });
    const part = pickProfile(
      withLensProfile(automaticLensPart(lens), adobe(TELE)),
      { id: 'built-in', kind: 'built-in' },
      lens,
    );

    expect(lensProfileOf(part)).toBeNull();
    expect(part.builtIn).toBe(true);
  });

  it('switching profile corrections on with no profile chosen takes the automatic one', () => {
    const off = { ...defaultPart('lens'), enabled: false };

    expect(lensProfileOf(toggleProfile(off, original()))).toEqual(adobe(ZOOM));
    expect(toggleProfile(off, original()).enabled).toBe(true);
    expect(lensProfileOf(toggleProfile(off, original({ adobe: [], lensfun: [] })))).toBeNull();
  });
});

describe('withLensToSave', () => {
  const lens = original({ builtIn: RW2 });
  const fresh = () => {
    const edit = newEdit({ id: 'e', name: '' });
    edit.parts.lens = automaticLensPart(lens);
    return edit;
  };

  it('saves a new edit that is nothing but the automatic lens choice as Camera original', () => {
    expect(isUnedited(fresh())).toBe(false);
    expect(isUnedited(withLensToSave(fresh(), { fresh: true, original: lens }))).toBe(true);
  });

  it('keeps the automatic choice once anything else is changed, or the lens was chosen by hand', () => {
    const moved = fresh();
    moved.parts.light.exposure = 0.5;
    const picked = fresh();
    picked.parts.lens = withLensProfile(picked.parts.lens, adobe(TELE));

    expect(withLensToSave(moved, { fresh: true, original: lens }).parts.lens).toEqual(automaticLensPart(lens));
    expect(lensProfileOf(withLensToSave(picked, { fresh: true, original: lens }).parts.lens)).toEqual(adobe(TELE));
    expect(withLensToSave(fresh(), { fresh: false, original: lens }).parts.lens).toEqual(automaticLensPart(lens));
  });

  it('saves the choice rendered in place of an Adobe profile the folder lacks', () => {
    const edit = newEdit({ id: 'e', name: '' });
    edit.parts.lens = withLensProfile(edit.parts.lens, adobe(TELE));
    const none = original({ adobe: [] });

    expect(lensProfileOf(withLensToSave(edit, { fresh: false, original: none }).parts.lens)).toEqual({
      source: 'lensfun',
      ...LENSFUN_ZOOM,
    });
  });
});

describe("Lensfun's spellings of one maker", () => {
  const spellings = [
    'Nikon',
    'NIKON CORPORATION',
    'Carl Zeiss',
    'Zeiss',
    'Schneider-Kreuznach',
    'Schneider',
    'RICOH IMAGING COMPANY, LTD.',
    'Ricoh',
    'LEICA CAMERA AG',
    'Leica',
  ];

  it('are one entry in the Make menu, by its plain name', () => {
    expect(lensMakers(null, spellings, null)).toEqual(['Leica', 'Nikon', 'Ricoh', 'Schneider', 'Zeiss']);
  });

  it("give that maker's Model menu the lenses of every spelling", () => {
    const catalogue = {
      'NIKON CORPORATION': [{ maker: 'NIKON CORPORATION', model: 'Nikkor A' }],
      Nikon: [{ maker: 'Nikon', model: 'Nikkor B' }],
    };
    expect(lensModels(null, 'Nikon', catalogue).map((lens) => lens.model)).toEqual(['Nikkor A', 'Nikkor B']);
  });

  it('are found by their plain name', () => {
    expect(spellingsOf('Nikon', spellings)).toEqual(['Nikon', 'NIKON CORPORATION']);
  });
});
