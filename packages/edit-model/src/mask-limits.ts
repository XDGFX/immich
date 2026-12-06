// How much the engine takes of masks (engine/request/README.md, "Version 5: masks", `MASK_LIMITS`):
// a request past any of these is refused whole, so the editor stops a mask growing there instead.
// The limits are counted over every mask of the edit, a hidden one included, since it can be shown.

import type { Mask, MaskComp } from './masks.js';

export const MASK_LIMITS = {
  /** Masks in an edit. */
  masks: 32,
  /** Components in a mask. */
  comps: 32,
  /** Strokes in one brush component. */
  strokes: 1000,
  /** Points in one stroke. */
  points: 10_000,
  /** Strokes across the whole edit. */
  totalStrokes: 5000,
  /** Brush points across the whole edit. */
  totalPoints: 200_000,
};
export type MaskLimits = typeof MASK_LIMITS;

/** The numbers of a component the engine takes: a brush's size, a point, a radial's radii and angle. */
export const MASK_BOUNDS = {
  size: { min: 0, max: 400 },
  point: { min: -10, max: 11 },
  radius: { min: 0, max: 10 },
  angle: { min: -360, max: 360 },
};

/** What a mask ran out of room for. */
export type MaskLimit = 'masks' | 'comps' | 'strokes' | 'points';

type BrushComp = Extract<MaskComp, { kind: 'brush' }>;

const brushes = (masks: readonly Mask[]) =>
  masks.flatMap((mask) => mask.comps.filter((comp): comp is BrushComp => comp.kind === 'brush'));

/** The strokes and brush points of every mask together. */
export const maskTotals = (masks: readonly Mask[]) => {
  const strokes = brushes(masks).flatMap((comp) => comp.strokes);
  return { strokes: strokes.length, points: strokes.reduce((sum, stroke) => sum + stroke.pts.length, 0) };
};

/** The limit that stops one more mask, or null when there is room. */
export const limitOnMask = (masks: readonly Mask[], limits: MaskLimits = MASK_LIMITS): MaskLimit | null =>
  masks.length >= limits.masks ? 'masks' : null;

/** The limit that stops one more component in a mask (in a new mask when `mask` is undefined). */
export const limitOnComp = (
  masks: readonly Mask[],
  mask: Mask | undefined,
  limits: MaskLimits = MASK_LIMITS,
): MaskLimit | null => {
  if (!mask) {
    return limitOnMask(masks, limits);
  }
  return mask.comps.length >= limits.comps ? 'comps' : null;
};

/**
 * How many points a new stroke may have, in a brush component or in a new one (`comp` undefined),
 * and the limit that stops it when that is none.
 */
export const strokeRoom = (
  masks: readonly Mask[],
  comp: BrushComp | undefined,
  limits: MaskLimits = MASK_LIMITS,
): { points: number; limit: MaskLimit | null } => {
  const totals = maskTotals(masks);
  if ((comp?.strokes.length ?? 0) >= limits.strokes || totals.strokes >= limits.totalStrokes) {
    return { points: 0, limit: 'strokes' };
  }
  const points = Math.min(limits.points, limits.totalPoints - totals.points);
  return points > 0 ? { points, limit: null } : { points: 0, limit: 'points' };
};

/** The limit that stops a copy of a mask being added, or null when the copy fits. */
export const limitOnCopy = (masks: readonly Mask[], copy: Mask, limits: MaskLimits = MASK_LIMITS): MaskLimit | null => {
  const [now, more] = [maskTotals(masks), maskTotals([copy])];
  if (masks.length >= limits.masks) {
    return 'masks';
  }
  if (now.strokes + more.strokes > limits.totalStrokes) {
    return 'strokes';
  }
  return now.points + more.points > limits.totalPoints ? 'points' : null;
};

/** The first limit an edit's masks are past, or null: an import or a sync can bring more than fits. */
export const limitPassed = (masks: readonly Mask[], limits: MaskLimits = MASK_LIMITS): MaskLimit | null => {
  const totals = maskTotals(masks);
  if (masks.length > limits.masks) {
    return 'masks';
  }
  if (masks.some((mask) => mask.comps.length > limits.comps)) {
    return 'comps';
  }
  if (totals.strokes > limits.totalStrokes || brushes(masks).some((comp) => comp.strokes.length > limits.strokes)) {
    return 'strokes';
  }
  const longest = Math.max(0, ...brushes(masks).flatMap((comp) => comp.strokes.map((stroke) => stroke.pts.length)));
  return totals.points > limits.totalPoints || longest > limits.points ? 'points' : null;
};
