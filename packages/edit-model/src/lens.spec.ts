import { describe, expect, it } from 'vitest';
import { newEdit, type LensPart } from './edit.js';
import { toEngineRequest } from './engine-request.js';
import {
  automaticLens,
  lensfunUsable,
  lensProfileOf,
  lensRefusalSteps,
  lensToRender,
  toRequestLens,
  uncorrectedLens,
  withLensChoice,
  withLensProfile,
  type AdobeLensProfile,
  type OriginalLens,
} from './lens.js';
import { readSidecar, writeSidecar } from './sidecar.js';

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

const original = (lens: Partial<OriginalLens> = {}): OriginalLens => ({
  make: 'Example',
  model: 'EXAMPLE 18-55mm F3.5-5.6 KIT',
  focalLength: 18,
  aperture: 3.5,
  distance: null,
  builtIn: { kind: null, chromaticAberration: false, vignetting: false },
  adobe: [],
  lensfun: [],
  ...lens,
});

const lensPart = (): LensPart => newEdit({ id: 'e', name: 'n' }).parts.lens;
const adobe = (profile: typeof ZOOM): AdobeLensProfile => ({ source: 'adobe', ...profile });

describe('automaticLens', () => {
  const folder = [
    { ...ZOOM, matches: true },
    { ...TELE, matches: false },
  ];
  const lensfun = [{ ...LENSFUN_ZOOM, matches: true }];

  it('takes built-in correction before any profile', () => {
    const rw2 = original({
      builtIn: { kind: 'rw2-distortion', chromaticAberration: false, vignetting: false },
      adobe: folder,
      lensfun,
    });

    expect(automaticLens(rw2)).toEqual({ builtIn: true, profile: null });
  });

  it("takes the profiles folder's profile for the lens before Lensfun", () => {
    expect(automaticLens(original({ adobe: folder, lensfun }))).toEqual({ builtIn: false, profile: adobe(ZOOM) });
  });

  it('takes Lensfun when the profiles folder has no profile for the lens', () => {
    expect(automaticLens(original({ adobe: [{ ...TELE, matches: false }], lensfun }))).toEqual({
      builtIn: false,
      profile: { source: 'lensfun', ...LENSFUN_ZOOM },
    });
  });

  it('with no profiles folder, is built-in correction, then Lensfun, then nothing', () => {
    const builtIn = { kind: 'dng-warp', chromaticAberration: true, vignetting: true } as const;

    expect(automaticLens(original({ builtIn, lensfun }))).toEqual({ builtIn: true, profile: null });
    expect(automaticLens(original({ lensfun }))).toEqual({
      builtIn: false,
      profile: { source: 'lensfun', ...LENSFUN_ZOOM },
    });
    expect(automaticLens(original())).toEqual({ builtIn: false, profile: null });
  });
});

describe('a zoom with no focal length recorded', () => {
  const lensfun = [{ ...LENSFUN_ZOOM, matches: true }];
  const unrecorded = original({ focalLength: null, lensfun });

  it("is not given Lensfun's lens, which the engine would refuse, and the reason can be told", () => {
    expect(automaticLens(unrecorded)).toEqual({ builtIn: false, profile: null });
    expect(uncorrectedLens(unrecorded)).toBe('no-focal-length');
  });

  it('still takes a Lensfun prime, whose correction needs no focal length', () => {
    const prime = { maker: 'Example', model: 'Example 50mm f/2' };

    expect(automaticLens(original({ focalLength: null, lensfun: [{ ...prime, matches: true }] })).profile).toEqual({
      source: 'lensfun',
      ...prime,
    });
  });

  it('tells a lens nothing matches from one that is corrected, and from an original that records no lens', () => {
    expect(uncorrectedLens(original())).toBe('no-profile');
    expect(uncorrectedLens(original({ lensfun }))).toBeNull();
    expect(uncorrectedLens(original({ model: null }))).toBeNull();
    expect(lensfunUsable({ focalLength: 18 }, LENSFUN_ZOOM)).toBe(true);
  });
});

describe('lensToRender', () => {
  const pinned = withLensProfile(lensPart(), adobe(TELE));

  it('keeps a profile for another lens that the folder has, with no fallback', () => {
    const { lens, fallback } = lensToRender(
      pinned,
      original({
        adobe: [
          { ...ZOOM, matches: true },
          { ...TELE, matches: false },
        ],
      }),
    );

    expect(lensProfileOf(lens)).toEqual(adobe(TELE));
    expect(fallback).toBeNull();
  });

  it('finds a profile by its digest when the file has another name, whatever the case', () => {
    const renamed = { ...TELE, file: 'renamed.lcp', matches: false };
    const { lens, fallback } = lensToRender(
      withLensProfile(lensPart(), { ...adobe(TELE), digest: TELE.digest.toUpperCase() }),
      original({ adobe: [renamed] }),
    );

    expect(lens.profileFile).toBe('renamed.lcp');
    expect(fallback).toBeNull();
  });

  it('with no profiles folder, renders the automatic choice in its place and says so', () => {
    const { lens, fallback } = lensToRender(pinned, original({ lensfun: [{ ...LENSFUN_ZOOM, matches: true }] }));

    expect(lensProfileOf(lens)).toEqual({ source: 'lensfun', ...LENSFUN_ZOOM });
    expect(fallback).toEqual({
      profile: TELE.name,
      used: 'lensfun',
      usedName: `${LENSFUN_ZOOM.maker} ${LENSFUN_ZOOM.model}`,
    });
    expect(lensProfileOf(pinned)).toEqual(adobe(TELE));
  });

  it('falls back to built-in correction for an original that has it', () => {
    const { lens, fallback } = lensToRender(
      pinned,
      original({ builtIn: { kind: 'rw2-distortion', chromaticAberration: false, vignetting: false } }),
    );

    expect(toRequestLens(lens)).toMatchObject({ builtIn: true, profile: null });
    expect(fallback).toMatchObject({ used: 'built-in', usedName: null });
  });

  it('leaves a profile that is switched off alone, missing or not', () => {
    const off = { ...pinned, enabled: false };

    expect(lensToRender(off, original())).toEqual({ lens: off, fallback: null });
  });

  it('never asks built-in correction of an original without the data', () => {
    const { lens } = lensToRender({ ...lensPart(), builtIn: true }, original());

    expect(lens.builtIn).toBe(false);
  });
});

describe('lensRefusalSteps', () => {
  const RW2 = { kind: 'rw2-distortion', chromaticAberration: false, vignetting: false } as const;
  /** What each step asks of the host, and what it records. */
  const asked = (steps: ReturnType<typeof lensRefusalSteps>) =>
    steps.map(({ lens, fallback }) => {
      const { builtIn, profile } = toRequestLens(lens);
      return { builtIn, profile: profile && 'file' in profile ? profile.file : (profile?.model ?? null), fallback };
    });

  it("goes from a profile the host refused to the original's own data, then to no correction", () => {
    const part = withLensChoice(lensPart(), { builtIn: true, profile: adobe(TELE) });

    expect(asked(lensRefusalSteps(part, original({ builtIn: RW2 })))).toEqual([
      { builtIn: true, profile: null, fallback: { profile: TELE.name, used: 'built-in', usedName: null } },
      { builtIn: false, profile: null, fallback: { profile: TELE.name, used: 'none', usedName: null } },
    ]);
  });

  it('takes the automatic choice for the original when the refused profile was for another lens', () => {
    const part = withLensChoice(lensPart(), { builtIn: false, profile: adobe(TELE) });
    const folder = original({ adobe: [{ ...ZOOM, matches: true }] });

    expect(asked(lensRefusalSteps(part, folder))).toEqual([
      { builtIn: false, profile: ZOOM.file, fallback: { profile: TELE.name, used: 'adobe', usedName: ZOOM.name } },
      { builtIn: false, profile: null, fallback: { profile: TELE.name, used: 'none', usedName: null } },
    ]);
  });

  it('never asks again for what was refused: a profile the folder lists and the host still refuses is dropped', () => {
    const part = withLensChoice(lensPart(), { builtIn: false, profile: adobe(ZOOM) });
    const folder = original({ adobe: [{ ...ZOOM, matches: true }] });

    expect(asked(lensRefusalSteps(part, folder))).toEqual([
      { builtIn: false, profile: null, fallback: { profile: ZOOM.name, used: 'none', usedName: null } },
    ]);
  });

  it('for built-in correction the original has no data for, takes the automatic choice, then none', () => {
    const part = withLensChoice(lensPart(), { builtIn: true, profile: null });
    const folder = original({ adobe: [{ ...ZOOM, matches: true }] });

    expect(asked(lensRefusalSteps(part, folder))).toEqual([
      { builtIn: false, profile: ZOOM.file, fallback: { profile: null, used: 'adobe', usedName: ZOOM.name } },
      { builtIn: false, profile: null, fallback: { profile: null, used: 'none', usedName: null } },
    ]);
  });

  it("when the host cannot be asked about the original, falls back to the edit's own built-in choice, then none", () => {
    const part = withLensChoice(lensPart(), { builtIn: true, profile: adobe(TELE) });

    expect(asked(lensRefusalSteps(part, null)).map(({ builtIn, profile }) => ({ builtIn, profile }))).toEqual([
      { builtIn: true, profile: null },
      { builtIn: false, profile: null },
    ]);
  });

  it('keeps the manual sliders and the scales in every step', () => {
    const part = { ...withLensChoice(lensPart(), { builtIn: false, profile: adobe(TELE) }), manualDistortion: -8 };

    for (const { lens } of lensRefusalSteps(part, original())) {
      expect(lens.manualDistortion).toBe(-8);
    }
  });
});

describe('toRequestLens', () => {
  it("maps the part onto the request's lens group, Lightroom's numbers unchanged", () => {
    const part: LensPart = {
      ...withLensProfile(lensPart(), adobe(TELE)),
      distortionScale: 80,
      vignettingScale: 150,
      chromaticAberrationScale: 0,
      manualDistortion: 7,
      vignetteAmount: -12,
      vignetteMidpoint: 35,
    };

    expect(toRequestLens(part)).toEqual({
      enabled: true,
      builtIn: false,
      profile: { source: 'adobe', file: TELE.file, digest: TELE.digest },
      distortionScale: 80,
      vignettingScale: 150,
      chromaticAberrationScale: 0,
      manualDistortion: 7,
      vignetteAmount: -12,
      vignetteMidpoint: 35,
    });
  });

  it('sends a Lensfun lens by its maker and model, and an Adobe profile by whichever of file and digest it has', () => {
    expect(toRequestLens(withLensProfile(lensPart(), { source: 'lensfun', ...LENSFUN_ZOOM })).profile).toEqual({
      source: 'lensfun',
      ...LENSFUN_ZOOM,
    });
    expect(toRequestLens(withLensProfile(lensPart(), { ...adobe(TELE), file: null })).profile).toEqual({
      source: 'adobe',
      digest: TELE.digest,
    });
  });

  it('a profile in use replaces built-in correction; switched off, built-in applies and the profile is not sent', () => {
    const both = withLensChoice(lensPart(), { builtIn: true, profile: adobe(TELE) });

    expect(toRequestLens(both)).toMatchObject({ enabled: true, builtIn: false, profile: { source: 'adobe' } });
    expect(toRequestLens({ ...both, enabled: false })).toMatchObject({ enabled: false, builtIn: true, profile: null });
  });
});

describe('the lens part in an edit', () => {
  it('goes into the engine request only when it corrects something', () => {
    const edit = newEdit({ id: 'e', name: 'n' });
    expect(toEngineRequest(edit)).not.toHaveProperty('lens');

    edit.parts.lens = withLensChoice(edit.parts.lens, { builtIn: true, profile: null });
    expect(toEngineRequest(edit).lens).toEqual(toRequestLens(edit.parts.lens));
    expect(toEngineRequest(edit).lens).toMatchObject({ builtIn: true, profile: null });
  });

  it('reads back from a sidecar as it was written', () => {
    const edit = newEdit({ id: '7c0f4f0e-55a1-4c3f-9a51-0b1f0a6f2d10', name: '6 Dec 2026' });
    edit.parts.lens = {
      ...withLensChoice(edit.parts.lens, { builtIn: true, profile: adobe(TELE) }),
      enabled: false,
      distortionScale: 80,
      manualDistortion: -5,
      vignetteAmount: 20,
      vignetteMidpoint: 40,
    };

    const read = readSidecar(writeSidecar(undefined, { edits: [edit], currentId: edit.id }));

    expect(read).toMatchObject({ kind: 'edits', edits: [{ parts: { lens: edit.parts.lens } }] });
    expect(read.kind === 'edits' && lensProfileOf(read.edits[0].parts.lens)).toEqual(adobe(TELE));
  });
});
