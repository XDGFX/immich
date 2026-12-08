// An edit as the engine request, version 6 (engine/request/README.md), always: every field of a
// later version at its default renders as a request without it, so one version serves every edit. The browser preview and
// immich-render both render this, so the mapping lives here once. Lightroom-scale sliders
// (−100–100) become Fotufilm's units where the engine takes Fotufilm's.

import { cropField, type CropRequest } from './crop-request.js';
import { developRequest, FILM_HALATION_OFF, halationStandsIn, type DevelopRequest } from './develop-request.js';
import type { Edit, FilmBleach, FilmGrainMottle, LensPart } from './edit.js';
import { lensCorrects, toRequestLens, type RequestLens } from './lens.js';
import { toEngineMasks, type EngineMask } from './masks-request.js';

export const ENGINE_REQUEST_VERSION = 6;

type Band = { warmth: number; tint: number; level: number };

/** Fotufilm's film settings, in its own units (request version 6). */
export type FilmSettings = {
  /** Stops, one the film develops at. */
  push: number;
  /** 0, 0.5 or 1. */
  bleach: number;
  /** Years. */
  expired: number;
  grainModel: 'clump' | 'film';
  grainMottle: FilmGrainMottle;
  /** Multiplier of the film's crystal size. */
  grainSize: number;
  /** 0–1: each layer's own colour speckle (1) to one shared grain (0). */
  colourGrain: number;
  /** The output medium by Fotufilm's id; null is the film's own. */
  medium: string | null;
};

const BLEACH: Record<FilmBleach, number> = { off: 0, half: 0.5, full: 1 };

export type EngineRequest = DevelopRequest & {
  requestVersion: number;
  processVersion: number;
  film: { enabled: boolean; stock: string | null; strength: number; grain: number; halation: number } & FilmSettings;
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
    texture: number;
    clarity: number;
    dehaze: number;
  };
  colour: { enabled: boolean; vibrance: number; saturation: number };
  grade: { enabled: boolean; shadows: Band; midtones: Band; highlights: Band };
  grain: { enabled: boolean; amount: number; size: number; roughness: number };
  seed: number;
  /** Adobe's camera profile by name; absent is Camera default. */
  cameraProfile?: string;
  /** Lens corrections; absent is none. */
  lens?: RequestLens;
  /** Only when the edit crops, straightens, turns or mirrors; absent is the whole photograph. */
  crop?: CropRequest;
  /** The masks that change the picture, within the engine's bounds; absent is none. */
  masks?: EngineMask[];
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
  /**
   * False renders the whole photograph, neither turned nor cropped: what crop mode draws its frame
   * over, turning it on screen.
   */
  crop?: false;
};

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
  { id, processVersion, parts: { cameraProfile, lens, crop, masks, ...parts } }: Edit,
  options: EngineRequestOptions = {},
): EngineRequest => {
  const profile = options.cameraProfile === undefined ? cameraProfile.name : options.cameraProfile;
  const lensGroup = toRequestLens(options.lens ?? lens);
  const localMasks = toEngineMasks(masks);
  return {
    ...baseRequest(id, processVersion, parts),
    ...(profile ? { cameraProfile: profile } : {}),
    ...(lensCorrects(lensGroup) ? { lens: lensGroup } : {}),
    ...(options.crop === false ? {} : cropField(crop, ENGINE_REQUEST_VERSION)),
    ...(localMasks.length > 0 ? { masks: localMasks } : {}),
  };
};

const baseRequest = (
  id: string,
  processVersion: number,
  {
    film,
    light,
    colour,
    detail,
    grade,
    grain,
    effects,
  }: Omit<Edit['parts'], 'cameraProfile' | 'lens' | 'crop' | 'masks'>,
): EngineRequest => ({
  requestVersion: ENGINE_REQUEST_VERSION,
  processVersion,
  film: {
    enabled: film.enabled,
    stock: film.stock,
    strength: film.strength,
    grain: percent(film.grain),
    // The Effects panel's halation, once set, is the halation: the film's own is turned off.
    halation: halationStandsIn({ effects }) ? FILM_HALATION_OFF : film.halation,
    push: film.push,
    bleach: BLEACH[film.bleach],
    expired: film.expired,
    grainModel: film.grainModel === 'film' ? 'film' : 'clump',
    grainMottle: film.grainMottle,
    grainSize: percent(film.grainSize),
    colourGrain: percent(film.colourGrain),
    medium: film.medium,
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
    texture: light.texture,
    clarity: light.clarity,
    dehaze: light.dehaze,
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
  ...developRequest({ light, colour, detail, effects }),
});
