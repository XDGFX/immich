// The masks part as the engine takes it: the one place the mapping lives. The contract's version 5
// ("Version 5: masks" in engine/request/README.md) takes this shape as it is, and refuses a request
// past its bounds whole. The editor stops a mask growing at a limit (mask-limits.ts), but an import,
// a sync or a hand-edited sidecar can hold more: what is sent is then thinned to fit, so the
// photograph still renders, and the editor says so (`limitPassed`).

import { MASK_BOUNDS, MASK_LIMITS, type MaskLimits } from './mask-limits.js';
import { effectiveAdjustments, settleOps, type Mask, type MaskComp, type Pt } from './masks.js';

export type EngineMaskComp = MaskComp extends infer C ? (C extends MaskComp ? Omit<C, 'id'> : never) : never;

export type EngineMask = {
  /** The local adjustments where the mask's weight is 1, Amount already applied (masks.ts). */
  adjustments: Record<string, number>;
  /** The components in order, in turned-photograph fractions; the first always adds. */
  comps: EngineMaskComp[];
};

/** Local sliders the engine takes and does not render yet (the contract: accepted and ignored). */
export const UNRENDERED_LOCALS: readonly string[] = ['moire', 'defringe'];

type EngineBrush = Extract<EngineMaskComp, { kind: 'brush' }>;

const clamp = (value: number, { min, max }: { min: number; max: number }) => Math.min(max, Math.max(min, value));
const point = ({ x, y }: Pt): Pt => ({ x: clamp(x, MASK_BOUNDS.point), y: clamp(y, MASK_BOUNDS.point) });

/** At most `count` of a stroke's points, spread evenly along it, its two ends kept. */
const thinned = (pts: Pt[], count: number): Pt[] => {
  if (pts.length <= count) {
    return pts;
  }
  if (count <= 1) {
    return pts.slice(0, Math.max(count, 0));
  }
  return Array.from({ length: count }, (_, index) => pts[Math.round((index * (pts.length - 1)) / (count - 1))]);
};

/** A component with every number inside what the engine takes. */
const bounded = (comp: EngineMaskComp, limits: MaskLimits): EngineMaskComp => {
  switch (comp.kind) {
    case 'brush': {
      return {
        ...comp,
        strokes: comp.strokes.slice(0, limits.strokes).map((stroke) => ({
          ...stroke,
          size: clamp(stroke.size, MASK_BOUNDS.size),
          pts: thinned(stroke.pts, limits.points).map((each) => point(each)),
        })),
      };
    }
    case 'linear': {
      return { ...comp, a: point(comp.a), b: point(comp.b) };
    }
    case 'radial': {
      return {
        ...comp,
        c: point(comp.c),
        rx: clamp(comp.rx, MASK_BOUNDS.radius),
        ry: clamp(comp.ry, MASK_BOUNDS.radius),
        angle: comp.angle % MASK_BOUNDS.angle.max,
      };
    }
  }
};

const brushesOf = (masks: EngineMask[]) =>
  masks.flatMap((mask) => mask.comps.filter((comp): comp is EngineBrush => comp.kind === 'brush'));

/** Holds the strokes and brush points of all the masks together to the request's totals. */
const withinTotals = (masks: EngineMask[], limits: MaskLimits) => {
  // Strokes first: the earliest painted are kept.
  let strokesLeft = limits.totalStrokes;
  for (const brush of brushesOf(masks)) {
    brush.strokes = brush.strokes.slice(0, strokesLeft);
    strokesLeft -= brush.strokes.length;
  }
  // Then points: every stroke gives up the same share, until they fit.
  const strokes = brushesOf(masks).flatMap((brush) => brush.strokes);
  const total = () => strokes.reduce((sum, stroke) => sum + stroke.pts.length, 0);
  for (let share = limits.totalPoints / Math.max(total(), 1); total() > limits.totalPoints; share *= 0.9) {
    for (const stroke of strokes) {
      stroke.pts = thinned(stroke.pts, Math.max(1, Math.floor(stroke.pts.length * share)));
    }
  }
  return masks;
};

/**
 * The masks that change the picture, in order: hidden masks, masks that select nothing and masks
 * whose adjustments are all at rest are left out, so they cost the engine nothing. Whatever is past
 * the engine's bounds is cut to them: masks and components beyond the count are left out, a brush
 * keeps its first strokes, and strokes keep their shape with fewer points.
 */
export const toEngineMasks = (masks: readonly Mask[] = [], limits: MaskLimits = MASK_LIMITS): EngineMask[] =>
  withinTotals(
    masks
      .filter((mask) => mask.visible && mask.comps.length > 0)
      .map((mask) => ({
        adjustments: effectiveAdjustments(mask),
        comps: settleOps(mask.comps)
          .slice(0, limits.comps)
          .map(({ id: _id, ...comp }) => bounded(comp as EngineMaskComp, limits)),
      }))
      .filter((mask) => Object.keys(mask.adjustments).length > 0)
      .slice(0, limits.masks),
    limits,
  );
