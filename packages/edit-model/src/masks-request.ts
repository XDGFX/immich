// The masks part as the engine takes it: the one place the mapping lives. The contract's version 5
// ("Version 5: masks" in engine/request/README.md, on the engine half's branch) takes this shape
// as it is. toEngineRequest does not send it yet: this branch's request is version 2, and a request
// of an earlier version carrying masks is refused, so a mask's sliders do not change the picture.
// TODO(#35 integration): once ENGINE_REQUEST_VERSION is 5, send `masks: toEngineMasks(parts.masks)`
// from toEngineRequest and add a masks case to engine-request.schema.spec.ts. The contract refuses
// a request past its limits (MASK_LIMITS: 32 masks, 32 components a mask, 1000 strokes a brush,
// 10,000 points a stroke, 200,000 points and 5000 strokes in all); nothing here thins a mask to fit.

import { effectiveAdjustments, settleOps, type Mask, type MaskComp } from './masks.js';

export type EngineMaskComp = MaskComp extends infer C ? (C extends MaskComp ? Omit<C, 'id'> : never) : never;

export type EngineMask = {
  /** The local adjustments where the mask's weight is 1, Amount already applied (masks.ts). */
  adjustments: Record<string, number>;
  /** The components in order, in turned-photograph fractions; the first always adds. */
  comps: EngineMaskComp[];
};

/**
 * The masks that change the picture, in order: hidden masks, masks that select nothing and masks
 * whose adjustments are all at rest are left out, so they cost the engine nothing.
 */
export const toEngineMasks = (masks: readonly Mask[] = []): EngineMask[] =>
  masks
    .filter((mask) => mask.visible && mask.comps.length > 0)
    .map((mask) => ({
      adjustments: effectiveAdjustments(mask),
      comps: settleOps(mask.comps).map(({ id: _id, ...comp }) => comp as EngineMaskComp),
    }))
    .filter((mask) => Object.keys(mask.adjustments).length > 0);
