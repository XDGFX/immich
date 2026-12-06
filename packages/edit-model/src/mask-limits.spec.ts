import { describe, expect, it } from 'vitest';
import {
  limitOnComp,
  limitOnCopy,
  limitOnMask,
  limitPassed,
  MASK_LIMITS,
  maskTotals,
  strokeRoom,
  type MaskLimits,
} from './mask-limits.js';
import { defaultBrush, newMask, type Mask, type MaskComp } from './masks.js';

type Brush = Extract<MaskComp, { kind: 'brush' }>;

/** Limits small enough to reach in a test; the rules are the same at any size. */
const SMALL: MaskLimits = { masks: 3, comps: 2, strokes: 2, points: 4, totalStrokes: 5, totalPoints: 10 };

const stroke = (points: number) => ({
  ...defaultBrush(),
  erase: false,
  pts: Array.from({ length: points }, (_, index) => ({ x: index / 100, y: 0.5 })),
});
const brush = (id: string, ...strokes: number[]): Brush => ({
  id,
  kind: 'brush',
  op: 'add',
  invert: false,
  strokes: strokes.map((points) => stroke(points)),
});
const linear = (id: string): MaskComp => ({
  id,
  kind: 'linear',
  op: 'add',
  invert: false,
  a: { x: 0.5, y: 0.2 },
  b: { x: 0.5, y: 0.8 },
});
const mask = (id: string, ...comps: MaskComp[]): Mask => ({ ...newMask({ id, name: id }), comps });

describe("the engine's mask limits", () => {
  it("are the contract's (engine/request/README.md, Version 5: masks)", () => {
    expect(MASK_LIMITS).toEqual({
      masks: 32,
      comps: 32,
      strokes: 1000,
      points: 10_000,
      totalStrokes: 5000,
      totalPoints: 200_000,
    });
  });

  it('count the strokes and points of every mask, hidden ones too', () => {
    const hidden = { ...mask('b', brush('b1', 3)), visible: false };

    expect(maskTotals([mask('a', brush('a1', 2, 4), linear('a2')), hidden])).toEqual({ strokes: 3, points: 9 });
  });

  it('stop a mask too many', () => {
    const masks = [mask('a'), mask('b')];

    expect(limitOnMask(masks, SMALL)).toBeNull();
    expect(limitOnMask([...masks, mask('c')], SMALL)).toBe('masks');
  });

  it('stop a component too many in a mask, and a new mask for one when the edit is full of masks', () => {
    const full = mask('a', linear('a1'), linear('a2'));

    expect(limitOnComp([mask('a', linear('a1'))], mask('a', linear('a1')), SMALL)).toBeNull();
    expect(limitOnComp([full], full, SMALL)).toBe('comps');
    expect(limitOnComp([mask('a'), mask('b'), mask('c')], undefined, SMALL)).toBe('masks');
    expect(limitOnComp([mask('a')], undefined, SMALL)).toBeNull();
  });

  it('give a new stroke the points a stroke may have, or what is left for the whole edit if that is less', () => {
    const comp = brush('a1', 3);

    expect(strokeRoom([mask('a', comp)], comp, SMALL)).toEqual({ points: 4, limit: null });
    expect(strokeRoom([mask('a', comp), mask('b', brush('b1', 4))], comp, SMALL)).toEqual({ points: 3, limit: null });
    expect(strokeRoom([], undefined, SMALL)).toEqual({ points: 4, limit: null });
  });

  it('stop a stroke too many in a brush or in the whole edit, and any stroke once the points are used up', () => {
    const full = brush('a1', 1, 1);
    const spread = [mask('a', brush('a1', 1, 1), brush('a2', 1, 1)), mask('b', brush('b1', 1))];
    const heavy = [mask('a', brush('a1', 4), brush('a2', 4)), mask('b', brush('b1', 2))];

    expect(strokeRoom([mask('a', full)], full, SMALL)).toEqual({ points: 0, limit: 'strokes' });
    expect(strokeRoom(spread, undefined, SMALL)).toEqual({ points: 0, limit: 'strokes' });
    expect(strokeRoom(heavy, undefined, SMALL)).toEqual({ points: 0, limit: 'points' });
  });

  it('stop a copy that would not fit', () => {
    const big = mask('a', brush('a1', 4), brush('a2', 2));

    expect(limitOnCopy([mask('a', linear('a1'))], mask('a', linear('a1')), SMALL)).toBeNull();
    expect(limitOnCopy([big], big, SMALL)).toBe('points');
    expect(
      limitOnCopy([mask('a', brush('a1', 1, 1), brush('a2', 1))], mask('a', brush('a1', 1, 1), brush('a2', 1)), SMALL),
    ).toBe('strokes');
    expect(limitOnCopy([mask('a'), mask('b'), mask('c')], mask('a'), SMALL)).toBe('masks');
  });

  it('say which limit masks from elsewhere are already past', () => {
    expect(limitPassed([mask('a', brush('a1', 4)), mask('b', brush('b1', 4, 2))], SMALL)).toBeNull();
    expect(limitPassed([mask('a'), mask('b'), mask('c'), mask('d')], SMALL)).toBe('masks');
    expect(limitPassed([mask('a', linear('1'), linear('2'), linear('3'))], SMALL)).toBe('comps');
    expect(limitPassed([mask('a', brush('a1', 1, 1, 1))], SMALL)).toBe('strokes');
    expect(limitPassed([mask('a', brush('a1', 5))], SMALL)).toBe('points');
    expect(limitPassed([mask('a', brush('a1', 4, 4)), mask('b', brush('b1', 3))], SMALL)).toBe('points');
  });
});
