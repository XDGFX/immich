// The masks part as the engine is to take it: the one place the mapping lives. The engine request
// has no masks group yet (engine/request/README.md), so toEngineRequest does not send this and a
// mask's sliders do not change the picture until the engine half of #35 adds the group.
// TODO(#35 engine half): add the group to the contract, bump ENGINE_REQUEST_VERSION, and send
// `masks: toEngineMasks(parts.masks)` from toEngineRequest; engine-request.schema.spec.ts then
// checks this shape against the contract.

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
