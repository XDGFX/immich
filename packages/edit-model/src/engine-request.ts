// An edit as the engine request, version 1 (engine/request/README.md). The browser preview and
// immich-render both render this, so the mapping lives here once. Lightroom-scale sliders
// (−100–100) become Fotufilm's units where the engine takes Fotufilm's.

import type { Edit } from './edit.js';

export const ENGINE_REQUEST_VERSION = 1;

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
};

/** Divides by 100 without the float noise of `x / 100` (35 / 100 is 0.35, not 0.35000000000000003). */
const percent = (value: number) => Number((value / 100).toPrecision(12));

export const toEngineRequest = ({
  processVersion,
  parts: { film, light, colour, grade, grain },
}: Edit): EngineRequest => ({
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
  seed: 0,
});
