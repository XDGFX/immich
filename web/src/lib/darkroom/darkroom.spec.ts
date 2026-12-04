import { Darkroom } from '#lib/darkroom/darkroom.svelte.ts';
import { newEdit } from '@immich/edit-model';

const label = { key: 'darkroom_step_slider' } as const;

/** A session with three slider steps: exposure 1, then 2, then contrast 30. */
const threeSteps = () => {
  const room = new Darkroom(newEdit({ id: 'e', name: 'n' }));
  room.set('light', 'exposure', 0.5);
  room.set('light', 'exposure', 1);
  room.commit(label);
  room.change('light', 'exposure', 2, label, 'slider');
  room.change('light', 'contrast', 30, label, 'slider');
  return room;
};

describe('Darkroom history', () => {
  it('records a drag as one step, from where it started to where it was let go', () => {
    const room = threeSteps();

    expect(room.steps).toHaveLength(3);
    expect(room.steps[0]).toMatchObject({ kind: 'slider' });
  });

  it('undoes and redoes edit steps in order', async () => {
    const room = threeSteps();

    await room.undo();
    expect([room.edit.parts.light.exposure, room.edit.parts.light.contrast]).toEqual([2, 0]);
    await room.undo();
    await room.undo();
    expect(room.edit.parts.light.exposure).toBe(0);
    await room.undo();
    expect(room.edit.parts.light.exposure).toBe(0);

    await room.redo();
    expect(room.edit.parts.light.exposure).toBe(1);
    await room.redo();
    await room.redo();
    expect([room.edit.parts.light.exposure, room.edit.parts.light.contrast]).toEqual([2, 30]);
  });

  it('jumps back to a history entry and forward again', async () => {
    const room = threeSteps();

    await room.goTo(1);
    expect([room.edit.parts.light.exposure, room.edit.parts.light.contrast]).toEqual([1, 0]);
    await room.goTo(0);
    expect(room.edit.parts.light.exposure).toBe(0);
    await room.goTo(3);
    expect([room.edit.parts.light.exposure, room.edit.parts.light.contrast]).toEqual([2, 30]);
  });

  it('drops the steps that were undone when a new change is made', async () => {
    const room = threeSteps();

    await room.goTo(1);
    room.change('light', 'blacks', -10, label, 'slider');
    await room.redo();

    expect(room.steps).toHaveLength(2);
    expect([room.edit.parts.light.exposure, room.edit.parts.light.blacks]).toEqual([1, -10]);
  });

  it('undoes a culling step through its own undo, in the same order as edits', async () => {
    const room = threeSteps();
    const calls: string[] = [];
    room.recordCull(
      { key: 'darkroom_step_trashed' },
      () => Promise.resolve(void calls.push('undo')),
      () => Promise.resolve(void calls.push('redo')),
    );

    await room.undo();
    expect(calls).toEqual(['undo']);
    expect(room.edit.parts.light.contrast).toBe(30);
    await room.undo();
    expect(room.edit.parts.light.contrast).toBe(0);
    await room.redo();
    await room.redo();

    expect(calls).toEqual(['undo', 'redo']);
  });
});

describe('Darkroom modes', () => {
  it('leaves the before view, then compare, and then reports nothing left to leave', () => {
    const room = new Darkroom(newEdit({ id: 'e', name: 'n' }));
    room.compare = 'side';
    room.showingBefore = true;

    expect(room.leaveMode()).toBe(true);
    expect([room.showingBefore, room.compare]).toEqual([false, 'side']);
    expect(room.leaveMode()).toBe(true);
    expect(room.compare).toBe('edit');
    expect(room.leaveMode()).toBe(false);
  });
});
