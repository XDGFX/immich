import { CropSession } from '#lib/darkroom/crop-mode.svelte.ts';
import { Darkroom } from '#lib/darkroom/darkroom.svelte.ts';
import { newEdit, newMask, type Mask } from '@immich/edit-model';

/** A photograph three by two, with a gradient running from its left quarter to its centre. */
const session = () => {
  const edit = newEdit({ id: 'e', name: 'n' });
  const sky: Mask = {
    ...newMask({ id: 'sky', name: 'Sky' }),
    comps: [{ id: 'c1', op: 'add', invert: false, kind: 'linear', a: { x: 0.25, y: 0.4 }, b: { x: 0.5, y: 0.4 } }],
  };
  edit.parts.masks = [sky];
  const room = new Darkroom(edit, { key: 'original', newId: 'e' });
  const gradient = () => {
    const [comp] = ($state.snapshot(room.edit.parts.masks) as Mask[])[0].comps;
    return comp.kind === 'linear' ? { a: comp.a, b: comp.b } : undefined;
  };
  return { room, crop: new CropSession(room, 1.5), gradient };
};

describe('crop mode and the masks', () => {
  it('turns the masks with the photograph, as one step that one undo takes back', async () => {
    const { room, crop, gradient } = session();
    const before = gradient();

    crop.rotate(true);

    expect(room.edit.parts.crop.quarterTurns).toBe(1);
    // (x, y) is at (1 − y, x) after a quarter turn clockwise.
    expect(gradient()).toEqual({ a: { x: 0.6, y: 0.25 }, b: { x: 0.6, y: 0.5 } });
    expect(room.steps.map((step) => step.kind)).toEqual(['crop']);

    await room.undo();
    expect(room.edit.parts.crop.quarterTurns).toBe(0);
    expect(gradient()).toEqual(before);
  });

  it('turns them back with a turn the other way', () => {
    const { crop, gradient } = session();
    const before = gradient();

    crop.rotate(true);
    crop.rotate(false);

    expect(gradient()).toEqual(before);
  });

  it('mirrors the masks with the photograph, in the same step', () => {
    const { room, crop, gradient } = session();

    crop.mirror();

    expect(room.edit.parts.crop.mirror).toBe(true);
    expect(gradient()).toEqual({ a: { x: 0.75, y: 0.4 }, b: { x: 0.5, y: 0.4 } });
    expect(room.steps.map((step) => step.kind)).toEqual(['crop']);
  });

  it('leaves the masks where they are for a change of the frame alone', () => {
    const { crop, gradient } = session();
    const before = gradient();

    crop.chooseRatio('1:1');

    expect(gradient()).toEqual(before);
  });
});
