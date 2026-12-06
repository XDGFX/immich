import { Darkroom } from '#lib/darkroom/darkroom.svelte.ts';
import { MaskSession, OVERLAY_COLOURS, SCROLL_RATE, SIZE_STEP } from '#lib/darkroom/masks.svelte.ts';
import {
  BRUSH_FIELDS,
  MASK_LIMITS,
  defaultBrush,
  newEdit,
  type Edit,
  type Mask,
  type MaskComp,
  type MaskLimits,
} from '@immich/edit-model';

const session = (edit: Edit = newEdit({ id: 'e', name: 'n' }), limits?: MaskLimits) => {
  const room = new Darkroom(edit, { key: 'original', newId: 'e' });
  let next = 0;
  const masking = new MaskSession(room, { newId: () => `id${next++}`, limits });
  return { room, masking, masks: () => $state.snapshot(room.edit.parts.masks) as Mask[] };
};

type Brush = Extract<MaskComp, { kind: 'brush' }>;

/** A stroke with the tool in hand, as the stage makes one. */
const stroke = (
  masking: MaskSession,
  pts = [
    { x: 0.2, y: 0.2 },
    { x: 0.3, y: 0.25 },
    { x: 0.4, y: 0.2 },
  ],
) => {
  const started = masking.startStroke(pts[0]);
  for (const point of pts.slice(1)) {
    masking.extendStroke(point);
  }
  if (started) {
    masking.endStroke();
  }
  return started;
};

/** A gradient dragged out with the tool in hand. */
const gradient = (masking: MaskSession, to = { x: 0.5, y: 0.8 }) => {
  masking.startGradient({ x: 0.5, y: 0.2 });
  masking.shape((comp) => {
    if (comp.kind === 'linear') {
      comp.b = to;
    } else if (comp.kind === 'radial') {
      comp.rx = 0.2;
      comp.ry = 0.1;
    }
  });
  masking.endGradient(() => {});
};

describe('the tool in hand', () => {
  it('picking the tool in hand puts it down', () => {
    const { masking } = session();

    masking.pick('brush');
    expect(masking.tool).toBe('brush');
    masking.pick('linear');
    expect(masking.tool).toBe('linear');
    masking.pick('linear');
    expect(masking.tool).toBeNull();
  });

  it('the brush and the eraser each keep their own settings', () => {
    const { masking } = session();

    masking.pick('brush');
    masking.setBrush('size', 60);
    masking.setBrush('flow', 40);
    masking.pick('eraser');
    expect(masking.settings).toEqual(defaultBrush());
    masking.setBrush('size', 8);

    masking.pick('brush');
    expect(masking.settings).toMatchObject({ size: 60, flow: 40 });
    expect(masking.brushes.eraser.size).toBe(8);
  });

  it('Alt flips the brush to the eraser and back, settings and all', () => {
    const { masking } = session();
    masking.pick('brush');
    masking.setBrush('size', 60);

    masking.alt = true;
    expect(masking.erasing).toBe(true);
    expect(masking.shownTool).toBe('eraser');
    expect(masking.settings.size).toBe(BRUSH_FIELDS.size.default);

    masking.pick('eraser');
    expect(masking.erasing).toBe(false);
    expect(masking.shownTool).toBe('brush');
  });

  it('scrolling resizes in proportion: the same scroll is the same share of any size', () => {
    const { masking } = session();
    masking.pick('brush');
    masking.setBrush('size', 10);
    masking.scroll(-100, { shift: false, lines: false });
    const small = masking.settings.size;
    masking.setBrush('size', 40);
    masking.scroll(-100, { shift: false, lines: false });

    expect(small).toBeCloseTo(10 * Math.exp(100 * SCROLL_RATE), 1);
    expect(masking.settings.size / 40).toBeCloseTo(small / 10, 1);
    expect(masking.settings.feather).toBe(BRUSH_FIELDS.feather.default);

    masking.scroll(100, { shift: false, lines: false });
    expect(masking.settings.size).toBeLessThan(40 * Math.exp(100 * SCROLL_RATE));
  });

  it('Shift-scroll changes the feather and leaves the size', () => {
    const { masking } = session();
    masking.pick('eraser');
    masking.scroll(200, { shift: true, lines: false });

    expect(masking.brushes.eraser.feather).toBeLessThan(BRUSH_FIELDS.feather.default);
    expect(masking.brushes.eraser.size).toBe(BRUSH_FIELDS.size.default);
    expect(masking.brushes.brush.feather).toBe(BRUSH_FIELDS.feather.default);
  });

  it('a scroll with no brush in hand is left to the page', () => {
    const { masking } = session();
    masking.pick('linear');

    expect(masking.scroll(-100, { shift: false, lines: false })).toBe(false);
  });

  it('the bracket keys step the size, within its range', () => {
    const { masking } = session();
    const press = (key: string) => masking.keyAction({ key, shiftKey: false }, { masking: true, enter: () => {} })?.();
    expect(masking.keyAction({ key: ']', shiftKey: false }, { masking: true, enter: () => {} })).toBeUndefined();

    masking.pick('brush');
    masking.setBrush('size', 50);
    press(']');
    expect(masking.settings.size).toBeCloseTo(50 * SIZE_STEP, 1);
    press('[');
    press('[');
    expect(masking.settings.size).toBeCloseTo(50 / SIZE_STEP, 1);

    masking.setBrush('size', 99);
    press(']');
    expect(masking.settings.size).toBe(BRUSH_FIELDS.size.max);
  });
});

describe('a gesture', () => {
  it('writes the edit once, when it ends, as one step that undo takes back', async () => {
    const { room, masking, masks } = session();
    masking.pick('brush');

    masking.startStroke({ x: 0.2, y: 0.2 });
    masking.extendStroke({ x: 0.3, y: 0.25 });
    expect(masks()).toEqual([]);
    expect(masking.masks[0].comps[0]).toMatchObject({ kind: 'brush' });
    expect(room.steps).toHaveLength(0);

    masking.endStroke();
    expect(room.steps.map((step) => step.kind)).toEqual(['mask']);
    expect((masks()[0].comps[0] as Brush).strokes[0].pts).toEqual([
      { x: 0.2, y: 0.2 },
      { x: 0.3, y: 0.25 },
    ]);

    await room.undo();
    expect(masks()).toEqual([]);
    expect(masking.mask).toBeNull();
  });

  it('a stroke takes the settings in hand and skips a point that did not move', () => {
    const { masking, masks } = session();
    masking.pick('brush');
    masking.setBrush('size', 33);
    masking.setBrush('density', 70);
    stroke(masking, [
      { x: 0.2, y: 0.2 },
      { x: 0.2, y: 0.2 },
      { x: 0.300001, y: 0.2 },
    ]);

    expect((masks()[0].comps[0] as Brush).strokes).toEqual([
      {
        size: 33,
        feather: 60,
        flow: 100,
        density: 70,
        erase: false,
        pts: [
          { x: 0.2, y: 0.2 },
          { x: 0.3, y: 0.2 },
        ],
      },
    ]);
  });

  it('works on an edit saved before masks existed', () => {
    const old = newEdit({ id: 'e', name: 'n' });
    delete (old.parts as { masks?: unknown }).masks;
    const { masking, masks } = session(old);

    expect(masking.masks).toEqual([]);
    masking.newMask();
    expect(masks()).toHaveLength(1);
  });
});

describe('the brush and the eraser', () => {
  it('the brush makes a mask and a brush component, then paints into that component', () => {
    const { masking, masks } = session();
    masking.pick('brush');
    stroke(masking);
    stroke(masking);

    expect(masks()).toHaveLength(1);
    expect(masks()[0].comps).toHaveLength(1);
    expect(masks()[0].comps[0]).toMatchObject({ kind: 'brush', op: 'add' });
    expect((masks()[0].comps[0] as Brush).strokes.map((each) => each.erase)).toEqual([false, false]);
  });

  it('the eraser erases from the selected brush', () => {
    const { masking, masks } = session();
    masking.pick('brush');
    stroke(masking);
    masking.pick('eraser');
    masking.setBrush('size', 5);
    stroke(masking);

    expect(masks()[0].comps).toHaveLength(1);
    expect((masks()[0].comps[0] as Brush).strokes.map(({ erase, size }) => ({ erase, size }))).toEqual([
      { erase: false, size: BRUSH_FIELDS.size.default },
      { erase: true, size: 5 },
    ]);
  });

  it('Alt with the brush erases, with the eraser’s settings', () => {
    const { masking, masks } = session();
    masking.pick('brush');
    stroke(masking);
    masking.brushes.eraser.size = 7;
    masking.alt = true;
    stroke(masking);

    expect((masks()[0].comps[0] as Brush).strokes.at(-1)).toMatchObject({ erase: true, size: 7 });
  });

  it('erasing a mask with no brush selected subtracts a new brush from it', () => {
    const { masking, masks } = session();
    masking.pick('linear');
    gradient(masking);
    masking.pick('eraser');
    stroke(masking);

    expect(masks()[0].comps.map(({ kind, op }) => ({ kind, op }))).toEqual([
      { kind: 'linear', op: 'add' },
      { kind: 'brush', op: 'subtract' },
    ]);
    // The brush subtracts; its own strokes paint.
    expect((masks()[0].comps[1] as Brush).strokes.map((each) => each.erase)).toEqual([false]);
    expect(masking.selectedComp).toBe(masks()[0].comps[1].id);
  });

  it('with nothing to erase from, the eraser does nothing', () => {
    const { room, masking, masks } = session();
    masking.pick('eraser');

    expect(stroke(masking)).toBe(false);
    expect(masks()).toEqual([]);
    expect(room.steps).toHaveLength(0);
  });
});

describe('modifiers and operations', () => {
  it('a new gradient adds; with Alt it subtracts; with Shift and Alt it intersects', () => {
    const { masking, masks } = session();
    masking.pick('linear');
    gradient(masking);
    masking.pick('radial');
    masking.alt = true;
    gradient(masking);
    masking.pick('linear');
    masking.shift = true;
    gradient(masking);

    expect(masks()[0].comps.map(({ kind, op }) => ({ kind, op }))).toEqual([
      { kind: 'linear', op: 'add' },
      { kind: 'radial', op: 'subtract' },
      { kind: 'linear', op: 'intersect' },
    ]);
  });

  it('the first component adds whatever is held', () => {
    const { masking, masks } = session();
    masking.pick('radial');
    masking.alt = true;
    gradient(masking);

    expect(masks()[0].comps[0].op).toBe('add');
  });

  it("a component's mark cycles its operation, but not the first's", () => {
    const { masking, masks } = session();
    masking.pick('linear');
    gradient(masking);
    masking.pick('radial');
    gradient(masking);
    const [first, second] = masks()[0].comps;

    masking.cycleOp(second.id);
    expect(masks()[0].comps[1].op).toBe('subtract');
    masking.cycleOp(second.id);
    expect(masks()[0].comps[1].op).toBe('intersect');
    masking.cycleOp(second.id);
    expect(masks()[0].comps[1].op).toBe('add');
    masking.cycleOp(first.id);
    expect(masks()[0].comps[0].op).toBe('add');
  });

  it('deleting the first component leaves the next one adding', () => {
    const { masking, masks } = session();
    masking.pick('linear');
    gradient(masking);
    masking.pick('radial');
    masking.alt = true;
    gradient(masking);

    masking.deleteComp(masks()[0].comps[0].id);

    expect(masks()[0].comps.map(({ kind, op }) => ({ kind, op }))).toEqual([{ kind: 'radial', op: 'add' }]);
  });

  it('a placed gradient puts the tool down and stays selected, for its handles', () => {
    const { masking, masks } = session();
    masking.pick('linear');
    gradient(masking);

    expect(masking.tool).toBeNull();
    expect(masking.comp?.id).toBe(masks()[0].comps[0].id);
  });
});

describe('the overlay', () => {
  it('comes up when a tool is picked on an undeveloped mask and goes when the tool is put down', () => {
    const { masking } = session();

    expect(masking.overlayMask).toBeNull();
    masking.pick('brush');
    stroke(masking);
    expect(masking.overlayOn).toBe(true);
    expect(masking.overlayMask).toBe(masking.selectedMask);

    masking.putDown();
    expect(masking.overlayMask).toBeNull();
  });

  it('goes when a slider moves, and a tool picked on the developed mask does not bring it back', () => {
    const { masking } = session();
    masking.pick('brush');
    stroke(masking);

    masking.setAdjustment('exposure', 0.5);
    expect(masking.overlayOn).toBe(false);
    masking.commitSlider({ key: 'darkroom_step_slider' });

    masking.putDown();
    masking.pick('brush');
    expect(masking.overlayMask).toBeNull();
  });

  it('Amount is a slider too', () => {
    const { masking, masks } = session();
    masking.pick('brush');
    stroke(masking);

    masking.setAmount(60);
    masking.commitSlider({ key: 'darkroom_step_slider' });

    expect(masking.overlayOn).toBe(false);
    expect(masks()[0].amount).toBe(60);
  });

  it('shows a hovered mask whatever else is so', () => {
    const { masking } = session();
    masking.newMask();
    const first = masking.selectedMask!;
    masking.newMask();
    masking.overlayOn = false;

    masking.hoverMask = first;
    expect(masking.overlayMask).toBe(first);
    masking.hoverMask = null;
    expect(masking.overlayMask).toBeNull();
  });

  it('O flips it and Shift-O cycles through the four colours', () => {
    const { masking } = session();
    const press = (key: string, shiftKey = false) =>
      masking.keyAction({ key, shiftKey }, { masking: true, enter: () => {} })?.();
    masking.newMask();
    masking.overlayOn = false;

    press('o');
    expect(masking.overlayMask).toBe(masking.selectedMask);
    press('o');
    expect(masking.overlayMask).toBeNull();

    const seen = [OVERLAY_COLOURS[masking.overlayColour]];
    for (let turn = 0; turn < OVERLAY_COLOURS.length; turn++) {
      press('O', true);
      seen.push(OVERLAY_COLOURS[masking.overlayColour]);
    }
    expect(seen).toEqual(['#e0533d', '#4fbf6a', '#4f86e0', '#f2f2f2', '#e0533d']);
  });
});

describe("the engine's limits", () => {
  /** Limits small enough to reach by hand; the session's rules are the same at any size. */
  const SMALL: MaskLimits = { masks: 2, comps: 2, strokes: 2, points: 3, totalStrokes: 3, totalPoints: 7 };
  const line = (points: number) => Array.from({ length: points }, (_, index) => ({ x: 0.1 + index / 100, y: 0.5 }));

  it('makes no mask beyond what an edit may hold, records no step for it, and says which limit', () => {
    const { room, masking, masks } = session(undefined, SMALL);
    masking.newMask();
    masking.newMask();
    expect(masking.limitHit).toBeNull();

    masking.newMask();

    expect(masks()).toHaveLength(SMALL.masks);
    expect(room.steps).toHaveLength(SMALL.masks);
    expect(masking.limitHit).toBe('masks');
  });

  it("holds the contract's own limits unless told otherwise", () => {
    const { masking, masks } = session();
    for (let count = 0; count <= MASK_LIMITS.masks; count++) {
      masking.newMask();
    }

    expect(masks()).toHaveLength(MASK_LIMITS.masks);
    expect(masking.limitHit).toBe('masks');
  });

  it('starts no gradient in a mask that is full of components, and leaves the one selected as it was', () => {
    const { masking, masks } = session(undefined, SMALL);
    masking.pick('linear');
    gradient(masking);
    masking.pick('linear');
    gradient(masking);
    const before = masks();

    masking.pick('linear');
    const started = masking.startGradient({ x: 0.1, y: 0.1 });

    // Nothing started: the stage has no gesture to carry on, so no drag reshapes the selected one.
    expect(started).toBe(false);
    expect(masking.gesturing).toBe(false);
    expect(masks()).toEqual(before);
    expect(masks()[0].comps).toHaveLength(SMALL.comps);
    expect(masking.limitHit).toBe('comps');
  });

  it('stops a stroke where it has all the points a stroke may have, and keeps what was painted', () => {
    const { masking, masks } = session(undefined, SMALL);
    masking.pick('brush');

    expect(stroke(masking, line(6))).toBe(true);

    expect((masks()[0].comps[0] as Brush).strokes[0].pts).toHaveLength(SMALL.points);
    expect(masking.limitHit).toBe('points');
  });

  it('gives a stroke only the points the whole edit has left', () => {
    const { masking, masks } = session(undefined, SMALL);
    masking.pick('brush');
    stroke(masking, line(3));
    stroke(masking, line(3));
    masking.newMask();

    stroke(masking, line(3));

    const strokes = masks().flatMap((mask) => mask.comps.flatMap((comp) => (comp as Brush).strokes));
    expect(strokes.map(({ pts }) => pts.length)).toEqual([3, 3, SMALL.totalPoints - 6]);
  });

  it('starts no stroke in a brush that is full of strokes, until one is removed', () => {
    const { masking, masks } = session(undefined, SMALL);
    masking.pick('brush');
    stroke(masking, line(2));
    stroke(masking, line(2));

    expect(stroke(masking, line(2))).toBe(false);
    expect((masks()[0].comps[0] as Brush).strokes).toHaveLength(SMALL.strokes);
    expect(masking.limitHit).toBe('strokes');

    masking.deleteComp(masks()[0].comps[0].id);

    expect(masking.limitHit).toBeNull();
    expect(stroke(masking, line(2))).toBe(true);
  });

  it('makes no copy of a mask that would not fit', () => {
    const { masking, masks } = session(undefined, SMALL);
    masking.pick('brush');
    stroke(masking, line(3));
    stroke(masking, line(3));

    masking.duplicate(masks()[0].id);

    expect(masks()).toHaveLength(1);
    expect(masking.limitHit).toBe('strokes');
  });

  it('says when masks that came from elsewhere are already past a limit', () => {
    const edit = newEdit({ id: 'e', name: 'n' });
    const { masking } = session(edit, SMALL);
    expect(masking.overLimit).toBeNull();

    const { masking: full, room } = session(newEdit({ id: 'f', name: 'n' }), SMALL);
    room.update((draft) => {
      draft.parts.masks = ['a', 'b', 'c'].map((id) => ({
        id,
        name: id,
        visible: true,
        amount: 100,
        comps: [],
        adj: {},
      }));
    });

    expect(full.overLimit).toBe('masks');
  });
});

describe('the list', () => {
  it('a slider at rest is not kept, and a moved one is', () => {
    const { masking, masks } = session();
    masking.newMask();
    masking.setAdjustment('clarity', 30);
    masking.setAdjustment('texture', 10);
    masking.setAdjustment('texture', 0);
    masking.commitSlider({ key: 'darkroom_step_slider' });

    expect(masks()[0].adj).toEqual({ clarity: 30 });
  });

  it('duplicates, renames, hides and deletes a mask, each as a step', () => {
    const { room, masking, masks } = session();
    masking.pick('linear');
    gradient(masking);
    const id = masks()[0].id;

    masking.duplicate(id);
    expect(masks().map((mask) => mask.name)).toEqual(['Mask 1', 'Mask 1 copy']);
    expect(masks()[1].comps[0].id).not.toBe(masks()[0].comps[0].id);
    expect(masking.selectedMask).toBe(masks()[1].id);

    masking.rename(id, '  Sky ');
    masking.toggleVisible(id);
    expect(masks()[0]).toMatchObject({ name: 'Sky', visible: false });

    masking.deleteMask(masks()[1].id);
    expect(masks().map((mask) => mask.id)).toEqual([id]);
    expect(masking.selectedMask).toBe(id);
    expect(room.steps.map((step) => step.kind)).toEqual(['mask', 'mask', 'mask', 'mask', 'mask']);
  });

  it('inverting a mask from its menu inverts what it selects', () => {
    const { masking, masks } = session();
    masking.pick('linear');
    gradient(masking);

    masking.invert(masks()[0].id);

    expect(masks()[0].comps[0]).toMatchObject({ op: 'add', invert: true });
  });
});

describe('keys', () => {
  const action = (masking: MaskSession, key: string, shiftKey: boolean, mode: boolean, enter = () => {}) =>
    masking.keyAction({ key, shiftKey }, { masking: mode, enter });

  it('K and M enter masking mode from Develop with the brush and the linear gradient; other mask keys do nothing there', () => {
    const { masking } = session();
    let entered = 0;
    const enter = () => entered++;

    action(masking, 'k', false, false, enter)?.();
    expect([entered, masking.tool]).toEqual([1, 'brush']);
    // K from Develop never puts down a brush left in hand.
    action(masking, 'k', false, false, enter)?.();
    expect([entered, masking.tool]).toEqual([2, 'brush']);
    action(masking, 'm', false, false, enter)?.();
    expect(masking.tool).toBe('linear');
    for (const key of ['e', 'n', 'o', '[']) {
      expect(action(masking, key, false, false), key).toBeUndefined();
    }
  });

  it('in masking mode: K, E, M and Shift-M pick the tools, N makes a mask, Esc puts the tool down first', () => {
    const { masking } = session();

    for (const [key, shift, tool] of [
      ['k', false, 'brush'],
      ['E', false, 'eraser'],
      ['m', false, 'linear'],
      ['M', true, 'radial'],
    ] as const) {
      action(masking, key, shift, true)?.();
      expect(masking.tool, key).toBe(tool);
    }

    action(masking, 'n', false, true)?.();
    expect(masking.masks).toHaveLength(1);

    action(masking, 'Escape', false, true)?.();
    expect(masking.tool).toBeNull();
    expect(action(masking, 'Escape', false, true)).toBeUndefined();
  });
});
