import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { lensProfileOf, toRequestLens, type OriginalLens } from '../lens.js';
import { parseCrs, type CrsSettings } from './crs.js';
import { flagsToShow, importLightroom, type ImportFlag } from './import.js';
import { needsOriginalLens } from './lens.js';

// crs: blocks laid out as Lightroom writes them, with invented lenses, files and digests.
const fixture = (name: string) =>
  parseCrs(readFileSync(new URL(`../fixtures/lightroom/${name}.xmp`, import.meta.url), 'utf8')) as CrsSettings;

const TELE = {
  name: 'Adobe (EXAMPLE 55-200mm F4-5.6 TELE)',
  file: 'EXAMPLE CAM (EXAMPLE 55-200mm F4-5.6 TELE) - RAW.lcp',
  digest: '0123456789abcdef0123456789abcdef',
  maker: 'Example',
  model: 'EXAMPLE 55-200mm F4-5.6 TELE',
};
const ZOOM = {
  name: 'Adobe (EXAMPLE 18-55mm F3.5-5.6 KIT)',
  file: 'EXAMPLE CAM (EXAMPLE 18-55mm F3.5-5.6 KIT) - RAW.lcp',
  digest: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  maker: 'Example',
  model: 'EXAMPLE 18-55mm F3.5-5.6 KIT',
};
const PRIME = {
  name: 'Adobe (EXAMPLE PRIME 50mm F2)',
  file: 'EXAMPLE RANGEFINDER (EXAMPLE PRIME 50mm F2) - RAW.lcp',
  digest: 'fedcba9876543210fedcba9876543210',
  maker: 'Example',
  model: 'EXAMPLE PRIME 50mm F2',
};
const LENSFUN_ZOOM = { maker: 'Example', model: 'Example 18-55mm f/3.5-5.6 Kit' };

/** A photograph taken with the 18-55, as GET /original describes its lens. */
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
const RW2 = { kind: 'rw2-distortion', chromaticAberration: false, vignetting: false } as const;

const context = (lens: OriginalLens | null) => ({ raw: true, asShotWhite: null, lens });
const flagOf = (flags: ImportFlag[], setting: string) => flags.find((flag) => flag.setting === setting);
const shownLensFlags = (flags: ImportFlag[]) =>
  flagsToShow(flags)
    .map((flag) => flag.setting)
    .filter((setting) => /^LensProfile/.test(setting));

describe("importing Lightroom's lens corrections", () => {
  it('pins the recorded profile though it is for another lens, with no flag', () => {
    const folder = [
      { ...ZOOM, matches: true },
      { ...TELE, matches: false },
    ];
    const { parts, flags } = importLightroom(fixture('lens-profile-other-lens'), context(original({ adobe: folder })));

    expect(lensProfileOf(parts.lens)).toEqual({ source: 'adobe', ...TELE });
    expect(parts.lens.enabled).toBe(true);
    expect(shownLensFlags(flags)).toEqual([]);
    expect(flagOf(flags, 'LensProfileDigest')).toMatchObject({ kind: 'exact', reason: { code: 'lens-as-recorded' } });
  });

  it("copies Lightroom's three scales and its manual distortion and vignetting", () => {
    const { parts, flags } = importLightroom(
      fixture('lens-profile-other-lens'),
      context(original({ adobe: [{ ...TELE, matches: false }] })),
    );

    expect(parts.lens).toMatchObject({
      distortionScale: 80,
      vignettingScale: 150,
      chromaticAberrationScale: 100,
      manualDistortion: 7,
      vignetteAmount: -12,
      vignetteMidpoint: 35,
    });
    expect(flagOf(flags, 'LensProfileDistortionScale')?.kind).toBe('exact');
    expect(flagOf(flags, 'LensManualDistortionAmount')).toMatchObject({
      kind: 'approximated',
      reason: { code: 'slider', setting: 'LensManualDistortionAmount', limitedTo: null },
    });
  });

  it('keeps a profile that is switched off pinned and off, so built-in correction applies', () => {
    const gh5 = original({ builtIn: RW2, adobe: [{ ...PRIME, matches: false }] });
    const { parts, flags } = importLightroom(fixture('lens-profile-off'), context(gh5));

    expect(lensProfileOf(parts.lens)).toMatchObject({
      source: 'adobe',
      file: PRIME.file,
      digest: PRIME.digest.toUpperCase(),
    });
    expect(parts.lens).toMatchObject({ enabled: false, builtIn: true });
    expect(toRequestLens(parts.lens)).toMatchObject({ enabled: false, builtIn: true, profile: null });
    expect(shownLensFlags(flags)).toEqual([]);
  });

  it('leaves the scales of a profile that is off out of built-in correction, which Lightroom never scaled', () => {
    const { parts, flags } = importLightroom(fixture('lens-profile-off'), context(original({ builtIn: RW2 })));

    expect(parts.lens.distortionScale).toBe(100);
    expect(flagOf(flags, 'LensProfileDistortionScale')).toMatchObject({
      kind: 'exact',
      reason: { code: 'lens-unused' },
    });
  });

  it('with no profiles folder, takes the automatic choice for a recorded profile and flags it approximated', () => {
    const none = original({ lensfun: [{ ...LENSFUN_ZOOM, matches: true }] });
    const { parts, flags } = importLightroom(fixture('lens-profile-other-lens'), context(none));

    expect(lensProfileOf(parts.lens)).toEqual({ source: 'lensfun', ...LENSFUN_ZOOM });
    expect(flagOf(flags, 'LensProfileName')).toEqual({
      setting: 'LensProfileName',
      kind: 'approximated',
      reason: {
        code: 'lens-profile-unavailable',
        profile: TELE.name,
        used: 'lensfun',
        usedName: `${LENSFUN_ZOOM.maker} ${LENSFUN_ZOOM.model}`,
      },
    });
    expect(shownLensFlags(flags)).toEqual([
      'LensProfileName',
      'LensProfileDistortionScale',
      'LensProfileVignettingScale',
    ]);
  });

  it('falls back to built-in correction on an original that has it', () => {
    const { parts, flags } = importLightroom(fixture('lens-profile-other-lens'), context(original({ builtIn: RW2 })));

    expect(toRequestLens(parts.lens)).toMatchObject({ builtIn: true, profile: null });
    expect(flagOf(flags, 'LensProfileName')?.reason).toMatchObject({ used: 'built-in', usedName: null });
  });

  it('keeps the profile as recorded while the original is not yet described', () => {
    const settings = fixture('lens-profile-other-lens');
    const { parts, flags } = importLightroom(settings, context(null));

    expect(lensProfileOf(parts.lens)).toMatchObject({ source: 'adobe', file: TELE.file });
    expect(shownLensFlags(flags)).toEqual([]);
    expect(needsOriginalLens(settings)).toBe(true);
    expect(needsOriginalLens(fixture('custom-white-balance'))).toBe(false);
  });

  it('drops lateral chromatic aberration removal and defringe when they are set, and only then', () => {
    const on = importLightroom(fixture('lens-profile-other-lens'), context(null)).flags;
    const off = importLightroom(fixture('lens-profile-off'), context(null)).flags;

    for (const setting of ['AutoLateralCA', 'DefringePurpleAmount']) {
      expect(flagOf(on, setting), setting).toMatchObject({ kind: 'dropped', reason: { code: 'lens-unsupported' } });
    }
    for (const setting of ['DefringeGreenAmount', 'DefringeGreenHueLo', 'DefringePurpleHueLo']) {
      expect(flagOf(on, setting)?.kind, setting).toBe('exact');
    }
    expect(flagOf(off, 'AutoLateralCA')?.kind).toBe('exact');
  });
});
