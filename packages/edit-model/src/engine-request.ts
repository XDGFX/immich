// An edit as the engine request, version 2 (engine/request/README.md), always: a version-2 request
// without a camera profile means what version 1 did, so one version serves every edit. The browser preview and
// immich-render both render this, so the mapping lives here once. Lightroom-scale sliders
// (−100–100) become Fotufilm's units where the engine takes Fotufilm's.

import type { Edit, LensPart } from './edit.js';
import { LENS_REQUEST_VERSION, lensCorrects, toRequestLens, type RequestLens } from './lens.js';

export const ENGINE_REQUEST_VERSION = 2;

type Band = { warmth: number; tint: number; level: number };

export type EngineRequest = {
  requestVersion: number;
  processVersion: number;
  film: { enabled: boolean; stock: string | null; strength: number; grain: number; halation: number };
  light: {
    enabled: boolean;
    temperature: number;
    tint: number;
    exposure: number;
    highlights: number;
    shadows: number;
    contrast: number;
    whites: number;
    blacks: number;
  };
  colour: { enabled: boolean; vibrance: number; saturation: number };
  grade: { enabled: boolean; shadows: Band; midtones: Band; highlights: Band };
  grain: { enabled: boolean; amount: number; size: number; roughness: number };
  seed: number;
  /** Adobe's camera profile by name; absent is Camera default. */
  cameraProfile?: string;
  /** Lens corrections, from request version 4; absent is none. */
  lens?: RequestLens;
};

export type EngineRequestOptions = {
  /**
   * The camera profile to render with, in place of the edit's: null renders Camera default. Used
   * when the edit's profile is not available, so the fallback is the caller's and always visible.
   */
  cameraProfile?: string | null;
  /**
   * The lens part to render with, in place of the edit's: the caller's fallback when the edit's
   * Adobe lens profile is not available (lens.ts, lensToRender).
   */
  lens?: LensPart;
};

/** Whether a request of this version carries `lens`: an older engine refuses a field it does not know. */
const carriesLens = (requestVersion: number) => requestVersion >= LENS_REQUEST_VERSION;

/** UTF-8 bytes of a string, without TextEncoder so the module needs no DOM or Node types. */
const utf8 = (text: string) => {
  const bytes: number[] = [];
  for (const char of text) {
    const code = char.codePointAt(0)!;
    if (code < 0x80) {
      bytes.push(code);
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code < 0x1_00_00) {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    } else {
      bytes.push(0xf0 | (code >> 18), 0x80 | ((code >> 12) & 0x3f), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    }
  }
  return bytes;
};

/**
 * The grain seed the contract asks for: the 32-bit FNV-1a hash of the edit id's UTF-8 bytes, so the
 * preview, the server's render and any re-render of one edit share a grain pattern.
 */
export const grainSeed = (editId: string) => {
  let hash = 0x81_1c_9d_c5;
  for (const byte of utf8(editId)) {
    hash = Math.imul(hash ^ byte, 0x01_00_01_93) >>> 0;
  }
  return hash >>> 0;
};

/** Divides by 100 without the float noise of `x / 100` (35 / 100 is 0.35, not 0.35000000000000003). */
const percent = (value: number) => Number((value / 100).toPrecision(12));

export const toEngineRequest = (
  { id, processVersion, parts: { cameraProfile, film, lens, light, colour, grade, grain } }: Edit,
  options: EngineRequestOptions = {},
): EngineRequest => {
  const profile = options.cameraProfile === undefined ? cameraProfile.name : options.cameraProfile;
  const lensGroup = toRequestLens(options.lens ?? lens);
  return {
    ...baseRequest(id, processVersion, { film, light, colour, grade, grain }),
    ...(profile ? { cameraProfile: profile } : {}),
    ...(carriesLens(ENGINE_REQUEST_VERSION) && lensCorrects(lensGroup) ? { lens: lensGroup } : {}),
  };
};

const baseRequest = (
  id: string,
  processVersion: number,
  { film, light, colour, grade, grain }: Omit<Edit['parts'], 'cameraProfile' | 'lens'>,
): EngineRequest => ({
  requestVersion: ENGINE_REQUEST_VERSION,
  processVersion,
  film: {
    enabled: film.enabled,
    stock: film.stock,
    strength: film.strength,
    grain: percent(film.grain),
    halation: film.halation,
  },
  light: {
    enabled: light.enabled,
    temperature: light.temperature,
    tint: light.tint,
    exposure: light.exposure,
    highlights: percent(light.highlights),
    shadows: percent(light.shadows),
    contrast: light.contrast,
    whites: light.whites,
    blacks: light.blacks,
  },
  colour: { enabled: colour.enabled, vibrance: percent(colour.vibrance), saturation: 1 + percent(colour.saturation) },
  grade: {
    enabled: grade.enabled,
    shadows: {
      warmth: percent(grade.shadowsWarmth),
      tint: percent(grade.shadowsTint),
      level: percent(grade.shadowsLevel),
    },
    midtones: {
      warmth: percent(grade.midtonesWarmth),
      tint: percent(grade.midtonesTint),
      level: percent(grade.midtonesLevel),
    },
    highlights: {
      warmth: percent(grade.highlightsWarmth),
      tint: percent(grade.highlightsTint),
      level: percent(grade.highlightsLevel),
    },
  },
  grain: { enabled: grain.enabled, amount: grain.amount, size: grain.size, roughness: grain.roughness },
  seed: grainSeed(id),
});
