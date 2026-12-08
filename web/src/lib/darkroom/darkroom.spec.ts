import { Darkroom } from '#lib/darkroom/darkroom.svelte.ts';
import { LOUPE_FIRST_MS } from '#lib/darkroom/detail-region.ts';
import { FIT } from '#lib/darkroom/zoom.ts';
import { newEdit } from '@immich/edit-model';

const label = { key: 'darkroom_step_slider' } as const;

/** A session with three slider steps: exposure 1, then 2, then contrast 30. */
const threeSteps = () => {
  const room = new Darkroom(newEdit({ id: 'e', name: 'n' }), { key: 'original', newId: 'e' });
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

describe('picking a version', () => {
  it('keeps the unsaved edit one undo away, with the version it was on', async () => {
    const room = new Darkroom(newEdit({ id: 'a', name: 'n' }), { key: 'saved:a', newId: 'fresh-1' });
    room.change('light', 'exposure', 1.5, label, 'slider');
    const other = newEdit({ id: 'b', name: 'b' });

    room.pick(other, { key: 'saved:b', newId: 'fresh-2' }, { key: 'darkroom_step_version' });

    expect(room.edit.id).toBe('b');
    expect(room.loaded).toEqual({ key: 'saved:b', newId: 'fresh-2' });
    expect(room.steps.map((step) => step.kind)).toEqual(['slider', 'version']);

    await room.undo();
    expect(room.edit).toMatchObject({ id: 'a', parts: { light: { exposure: 1.5 } } });
    expect(room.loaded).toEqual({ key: 'saved:a', newId: 'fresh-1' });

    await room.redo();
    expect(room.edit.id).toBe('b');
    expect(room.loaded.key).toBe('saved:b');
  });
});

describe('Darkroom unsaved', () => {
  it('is unsaved once the edit differs from the one opened, and saved again once saved or undone', async () => {
    const room = new Darkroom(newEdit({ id: 'e', name: 'n' }), { key: 'original', newId: 'e' });
    expect(room.unsaved).toBe(false);

    room.set('light', 'exposure', 1);
    room.commit(label);
    expect(room.unsaved).toBe(true);

    await room.undo();
    expect(room.unsaved).toBe(false);

    await room.redo();
    room.markSaved();
    expect(room.unsaved).toBe(false);
    room.set('light', 'exposure', 2);
    expect(room.unsaved).toBe(true);
  });
});

describe('Darkroom modes', () => {
  it('leaves the before view, then compare, and then reports nothing left to leave', () => {
    const room = new Darkroom(newEdit({ id: 'e', name: 'n' }), { key: 'original', newId: 'e' });
    room.compare = 'side';
    room.showingBefore = true;

    expect(room.leaveMode()).toBe(true);
    expect([room.showingBefore, room.compare]).toEqual([false, 'side']);
    expect(room.leaveMode()).toBe(true);
    expect(room.compare).toBe('edit');
    expect(room.leaveMode()).toBe(false);
  });

  it('goes back to fit from a zoom before it reports nothing left to leave', () => {
    const room = new Darkroom(newEdit({ id: 'e', name: 'n' }), { key: 'original', newId: 'e' });
    room.view = { zoom: 1, centre: { x: 0.3, y: 0.6 } };

    expect(room.leaveMode()).toBe(true);
    expect(room.view).toBe(FIT);
    expect(room.leaveMode()).toBe(false);
  });

  it('opens the loupe when a Detail control is used, and not for another', () => {
    const room = new Darkroom(newEdit({ id: 'e', name: 'n' }), { key: 'original', newId: 'e' });
    room.set('light', 'exposure', 1);
    expect(room.loupe.open).toBe(false);

    room.set('detail', 'sharpenAmount', 40);
    expect(room.loupe.open).toBe(true);
  });

  it('holds a detail change back until the loupe has drawn it, or LOUPE_FIRST_MS has passed; not at all while it is closed', async () => {
    vi.useFakeTimers();
    try {
      const room = new Darkroom(newEdit({ id: 'e', name: 'n' }), { key: 'original', newId: 'e' });
      let first = false;
      void room.loupeFirst('a').then(() => (first = true));
      await vi.advanceTimersByTimeAsync(0);
      expect(first).toBe(true);

      room.loupe.open = true;
      let drawn = false;
      void room.loupeFirst('b').then(() => (drawn = true));
      await vi.advanceTimersByTimeAsync(LOUPE_FIRST_MS - 1);
      expect(drawn).toBe(false);
      room.loupeDrew('b');
      await vi.advanceTimersByTimeAsync(0);
      expect(drawn).toBe(true);

      let late = false;
      void room.loupeFirst('c').then(() => (late = true));
      await vi.advanceTimersByTimeAsync(LOUPE_FIRST_MS);
      expect(late).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('steps the zoom within the space the preview measured, and not before it has', () => {
    const room = new Darkroom(newEdit({ id: 'e', name: 'n' }), { key: 'original', newId: 'e' });
    room.zoomStep(1);
    expect(room.view).toBe(FIT);

    room.zoomSpace = { stage: { width: 2000, height: 1000 }, frame: { width: 6000, height: 4000 } };
    room.zoomStep(1);
    expect(room.view.zoom).toBe(0.5);
  });
});
