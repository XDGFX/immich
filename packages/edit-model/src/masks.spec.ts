import { describe, expect, it } from 'vitest';
import { isUnedited, newEdit } from './edit.js';
import { toEngineMasks } from './masks-request.js';
import {
  applyStroke,
  BRUSH_FULL_RADIUS,
  brushRadius,
  brushSize,
  combine,
  copyMasks,
  duplicateMask,
  effectiveAdjustments,
  invertMask,
  isDeveloped,
  LOCAL_GROUPS,
  maskWeight,
  newMask,
  nextOp,
  shapeWeight,
  strokeCoverage,
  type Mask,
  type MaskComp,
  type Stroke,
} from './masks.js';

const PHOTO = { width: 300, height: 200 };

const stroke = (over: Partial<Stroke> = {}): Stroke => ({
  size: 20,
  feather: 50,
  flow: 100,
  density: 100,
  erase: false,
  pts: [
    { x: 0.2, y: 0.5 },
    { x: 0.5, y: 0.5 },
    { x: 0.8, y: 0.5 },
  ],
  ...over,
});

const brush: MaskComp = { id: 'c1', kind: 'brush', op: 'add', invert: false, strokes: [stroke()] };
const linear: MaskComp = {
  id: 'c2',
  kind: 'linear',
  op: 'add',
  invert: false,
  a: { x: 0.5, y: 0.2 },
  b: { x: 0.5, y: 0.8 },
};
const radial: MaskComp = {
  id: 'c3',
  kind: 'radial',
  op: 'add',
  invert: false,
  c: { x: 0.5, y: 0.5 },
  rx: 0.2,
  ry: 0.1,
  angle: 0,
  feather: 50,
};

const mask = (comps: MaskComp[], over: Partial<Mask> = {}): Mask => ({
  ...newMask({ id: 'm1', name: 'Mask 1' }),
  comps,
  ...over,
});

describe('the local adjustments', () => {
  it("are the ticket's four groups", () => {
    expect(Object.fromEntries(Object.entries(LOCAL_GROUPS).map(([group, keys]) => [group, Object.keys(keys)]))).toEqual(
      {
        light: ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks'],
        colour: ['temp', 'tint', 'hue', 'saturation', 'colourHue', 'colourSat'],
        effects: ['texture', 'clarity', 'dehaze'],
        detail: ['sharpness', 'noise', 'moire', 'defringe'],
      },
    );
  });

  it('Amount scales every moved adjustment but the colour swatch hue, and rests at 100', () => {
    expect(newMask({ id: 'm', name: 'm' }).amount).toBe(100);
    const moved = mask([], { amount: 50, adj: { exposure: 1, contrast: -40, colourHue: 200, colourSat: 60, tint: 0 } });

    expect(effectiveAdjustments(moved)).toEqual({ exposure: 0.5, contrast: -20, colourHue: 200, colourSat: 30 });
    expect(effectiveAdjustments({ ...moved, amount: 0 })).toEqual({});
  });

  it('a mask is developed once Amount or a slider has moved', () => {
    expect(isDeveloped(mask([brush]))).toBe(false);
    expect(isDeveloped(mask([], { adj: { clarity: 10 } }))).toBe(true);
    expect(isDeveloped(mask([], { amount: 90 }))).toBe(true);
    expect(isDeveloped(mask([], { adj: { clarity: 0 } }))).toBe(false);
  });
});

describe('what a mask selects', () => {
  it('a brush is full within its core of the path and gone at its radius', () => {
    const radius = brushRadius(20) * PHOTO.width;
    expect(radius).toBe(0.05 * 300);

    expect(strokeCoverage(stroke(), PHOTO, 150, 100)).toBe(1);
    expect(strokeCoverage(stroke(), PHOTO, 150, 100 + radius / 2)).toBe(1);
    expect(strokeCoverage(stroke(), PHOTO, 150, 100 + radius * 0.75)).toBeCloseTo(0.5, 6);
    expect(strokeCoverage(stroke(), PHOTO, 150, 100 + radius)).toBe(0);
    // Round ends: as far beyond the last point as to the side.
    expect(strokeCoverage(stroke(), PHOTO, 240 + radius * 0.75, 100)).toBeCloseTo(0.5, 6);
  });

  it("a brush's radius is a share of the longer edge, whichever that is", () => {
    expect(brushRadius(100)).toBe(BRUSH_FULL_RADIUS);
    expect(brushSize(brushRadius(37))).toBeCloseTo(37, 9);
    const tall = { width: 200, height: 300 };
    expect(strokeCoverage(stroke({ feather: 0 }), tall, 100, 150 + 14)).toBe(1);
    expect(strokeCoverage(stroke({ feather: 0 }), tall, 100, 150 + 16)).toBe(0);
  });

  it('a stroke that crosses itself lays down no more where it crosses', () => {
    const once = stroke({ flow: 50 });
    const twice = stroke({ flow: 50, pts: [...once.pts, { x: 0.5, y: 0.5 }, { x: 0.2, y: 0.5 }] });

    expect(shapeWeight({ ...brush, strokes: [twice] }, PHOTO, 150, 100)).toBe(
      shapeWeight({ ...brush, strokes: [once] }, PHOTO, 150, 100),
    );
  });

  it('flow builds up over strokes towards density, and never past it', () => {
    const soft = { flow: 50, density: 80, erase: false };

    expect(applyStroke(0, soft, 1)).toBeCloseTo(0.4, 12);
    expect(applyStroke(0.4, soft, 1)).toBeCloseTo(0.6, 12);
    expect(applyStroke(0.9, soft, 1)).toBe(0.9);
    expect(applyStroke(0.3, soft, 0)).toBe(0.3);
  });

  it('an erasing stroke takes away towards 1 − density, and never adds', () => {
    expect(applyStroke(1, { flow: 100, density: 100, erase: true }, 1)).toBe(0);
    expect(applyStroke(1, { flow: 50, density: 100, erase: true }, 1)).toBe(0.5);
    expect(applyStroke(1, { flow: 100, density: 60, erase: true }, 1)).toBeCloseTo(0.4, 12);
    expect(applyStroke(0.2, { flow: 100, density: 60, erase: true }, 1)).toBe(0.2);
  });

  it('a linear gradient is full at and behind a, half way between, and gone at b', () => {
    expect(shapeWeight(linear, PHOTO, 10, 0)).toBe(1);
    expect(shapeWeight(linear, PHOTO, 10, 40)).toBe(1);
    expect(shapeWeight(linear, PHOTO, 290, 100)).toBe(0.5);
    expect(shapeWeight(linear, PHOTO, 150, 160)).toBe(0);
    expect(shapeWeight(linear, PHOTO, 150, 199)).toBe(0);
  });

  it('a radial gradient is an ellipse in pixels, turned by its angle about its centre', () => {
    // 60 px by 20 px radii; the feathered half starts half way out.
    expect(shapeWeight(radial, PHOTO, 150 + 29, 100)).toBe(1);
    expect(shapeWeight(radial, PHOTO, 150 + 45, 100)).toBeCloseTo(0.5, 6);
    expect(shapeWeight(radial, PHOTO, 150 + 60, 100)).toBe(0);
    expect(shapeWeight(radial, PHOTO, 150, 100 + 15)).toBeCloseTo(0.5, 6);

    const turned = { ...radial, angle: 90 };
    expect(shapeWeight(turned, PHOTO, 150, 100 + 45)).toBeCloseTo(0.5, 6);
    expect(shapeWeight(turned, PHOTO, 150 + 15, 100)).toBeCloseTo(0.5, 6);
  });

  it('adds, subtracts and intersects in order, the first always adding', () => {
    expect(combine(0.5, 0.5, 'add')).toBe(0.75);
    expect(combine(0.5, 0.5, 'subtract')).toBe(0.25);
    expect(combine(0.5, 0.5, 'intersect')).toBe(0.25);

    const inside = [150, 100] as const;
    expect(maskWeight(mask([radial]), PHOTO, ...inside)).toBe(1);
    expect(maskWeight(mask([radial, { ...brush, op: 'subtract' }]), PHOTO, ...inside)).toBe(0);
    expect(maskWeight(mask([radial, { ...linear, op: 'intersect' }]), PHOTO, ...inside)).toBe(0.5);
    expect(maskWeight(mask([{ ...radial, op: 'subtract' }]), PHOTO, ...inside)).toBe(1);
    expect(maskWeight(mask([{ ...radial, invert: true }]), PHOTO, ...inside)).toBe(0);
    expect(maskWeight(mask([]), PHOTO, ...inside)).toBe(0);
  });

  it('an inverted mask selects exactly what it did not, whatever its stack', () => {
    const stack = mask([
      { ...radial, feather: 80 },
      { ...linear, op: 'subtract' },
      { ...brush, op: 'intersect', invert: true },
      { ...radial, id: 'c5', c: { x: 0.3, y: 0.4 }, op: 'add' },
    ]);
    const inverted = invertMask(stack);
    const twice = invertMask(inverted);

    expect(inverted.comps[0].op).toBe('add');
    for (const [x, y] of [
      [150, 100],
      [120, 90],
      [60, 60],
      [200, 110],
      [95, 80],
      [10, 190],
    ]) {
      expect(maskWeight(inverted, PHOTO, x, y)).toBeCloseTo(1 - maskWeight(stack, PHOTO, x, y), 12);
      expect(maskWeight(twice, PHOTO, x, y)).toBeCloseTo(maskWeight(stack, PHOTO, x, y), 12);
    }
    // The sample points are not all inside or all outside, or the check above would prove nothing.
    expect(maskWeight(stack, PHOTO, 95, 80)).toBeGreaterThan(0.9);
    expect(maskWeight(stack, PHOTO, 10, 190)).toBe(0);
    expect(invertMask({ ...stack, comps: [] }).comps).toEqual([]);
  });

  it("a component's mark cycles add, subtract, intersect", () => {
    expect([nextOp('add'), nextOp('subtract'), nextOp('intersect')]).toEqual(['subtract', 'intersect', 'add']);
  });
});

describe('masks in an edit', () => {
  it('a new edit has none, and an edit with one is edited', () => {
    const edit = newEdit({ id: 'e', name: 'e' });
    expect(edit.parts.masks).toEqual([]);
    expect(isUnedited(edit)).toBe(true);

    edit.parts.masks.push(mask([brush]));
    expect(isUnedited(edit)).toBe(false);
  });

  it('copies share nothing with their source', () => {
    const source = [mask([brush, linear, radial], { adj: { exposure: 0.5 } })];
    const copy = copyMasks(source);

    expect(copy).toEqual(source);
    expect(copy[0].comps[0]).not.toBe(source[0].comps[0]);
    expect(copy[0].adj).not.toBe(source[0].adj);
    const strokes = (comp: MaskComp) => (comp as Extract<MaskComp, { kind: 'brush' }>).strokes;
    expect(strokes(copy[0].comps[0])[0].pts).not.toBe(strokes(source[0].comps[0])[0].pts);
  });

  it('a duplicate takes new ids for itself and each component', () => {
    let next = 0;
    const copy = duplicateMask(mask([brush, radial]), { name: 'Mask 1 copy', ids: () => `n${next++}` });

    expect(copy).toMatchObject({ id: 'n0', name: 'Mask 1 copy' });
    expect(copy.comps.map((comp) => comp.id)).toEqual(['n1', 'n2']);
    expect(copy.comps.map(({ id: _id, ...comp }) => comp)).toEqual([brush, radial].map(({ id: _id, ...comp }) => comp));
  });
});

describe('the masks the engine is to take', () => {
  it('are the visible masks that select something and change something, with Amount applied', () => {
    const lit = mask([radial, { ...linear, op: 'subtract' }], { amount: 50, adj: { exposure: 1 } });
    const masks = [
      lit,
      mask([radial], { id: 'hidden', visible: false, adj: { exposure: 1 } }),
      mask([], { id: 'empty', adj: { exposure: 1 } }),
      mask([radial], { id: 'at-rest' }),
    ];

    expect(toEngineMasks(masks)).toEqual([
      {
        adjustments: { exposure: 0.5 },
        comps: [radial, { ...linear, op: 'subtract' }].map(({ id: _id, ...comp }) => comp),
      },
    ]);
    expect(toEngineMasks(undefined)).toEqual([]);
  });
});
