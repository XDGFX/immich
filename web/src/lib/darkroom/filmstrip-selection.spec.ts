import {
  RATED_AT_LEAST,
  clickFrame,
  keepInStrip,
  pickFrames,
  selectOnly,
  syncTargets,
  type SelectableFrame,
} from '#lib/darkroom/filmstrip-selection.ts';
import { describe, expect, it } from 'vitest';

const order = ['a', 'b', 'c', 'd', 'e'];
const plain = { toggle: false, range: false };
const toggle = { toggle: true, range: false };
const range = { toggle: false, range: true };
const ids = (selection: { ids: ReadonlySet<string> }) => [...selection.ids].sort();

const frame = (id: string, extra: Partial<SelectableFrame> = {}): SelectableFrame => ({
  id,
  isFavorite: false,
  isEdited: false,
  exifInfo: { rating: null },
  ...extra,
});

describe('clickFrame', () => {
  it('selects only the clicked frame on a plain click, and anchors there', () => {
    const selection = clickFrame({ ids: new Set(['a', 'b']), anchor: 'a' }, 'd', plain, order);
    expect(ids(selection)).toEqual(['d']);
    expect(selection.anchor).toBe('d');
  });

  it('toggles the clicked frame with ⌘, keeping the others, and moves the anchor', () => {
    const added = clickFrame(selectOnly('b'), 'd', toggle, order);
    expect(ids(added)).toEqual(['b', 'd']);
    expect(added.anchor).toBe('d');
    const removed = clickFrame(added, 'b', toggle, order);
    expect(ids(removed)).toEqual(['d']);
  });

  it('adds the range from the anchor to the clicked frame with ⇧, in either direction, keeping the anchor', () => {
    const forward = clickFrame(selectOnly('b'), 'd', range, order);
    expect(ids(forward)).toEqual(['b', 'c', 'd']);
    expect(forward.anchor).toBe('b');
    const backward = clickFrame({ ids: new Set(['e']), anchor: 'c' }, 'a', range, order);
    expect(ids(backward)).toEqual(['a', 'b', 'c', 'e']);
  });

  it('selects only the clicked frame with ⇧ when the anchor has left the strip', () => {
    expect(ids(clickFrame({ ids: new Set(['z']), anchor: 'z' }, 'c', range, order))).toEqual(['c']);
  });
});

describe('pickFrames', () => {
  const frames = [
    frame('a', { isEdited: true }),
    frame('b', { isFavorite: true }),
    frame('c', { exifInfo: { rating: RATED_AT_LEAST } }),
    frame('d', { exifInfo: { rating: RATED_AT_LEAST - 1 }, isEdited: true }),
    frame('e', { isFavorite: true, exifInfo: { rating: 5 } }),
  ];
  const from = { ids: new Set(['a']), anchor: 'a' };

  it.each([
    ['all', ['a', 'b', 'c', 'd', 'e']],
    ['favourites', ['a', 'b', 'e']],
    ['rated', ['a', 'c', 'e']],
    ['unedited', ['a', 'b', 'c', 'e']],
    ['none', ['a']],
  ] as const)('%s keeps the open photo and selects the frames that match', (pick, expected) => {
    expect(ids(pickFrames(from, frames, pick, 'a'))).toEqual(expected);
  });

  it('keeps the anchor', () => {
    expect(pickFrames({ ids: new Set(['a']), anchor: 'c' }, frames, 'all', 'a').anchor).toBe('c');
  });
});

describe('keepInStrip', () => {
  it('drops frames no longer in the strip', () => {
    expect(ids(keepInStrip({ ids: new Set(['a', 'b', 'x']), anchor: 'a' }, order, 'a'))).toEqual(['a', 'b']);
  });

  it('starts again from the open photo when it is not selected', () => {
    const selection = keepInStrip({ ids: new Set(['b', 'c']), anchor: 'b' }, order, 'd');
    expect(ids(selection)).toEqual(['d']);
    expect(selection.anchor).toBe('d');
  });
});

describe('syncTargets', () => {
  it('is the selection without the open photo, in filmstrip order', () => {
    expect(syncTargets({ ids: new Set(['e', 'b', 'c']), anchor: 'e' }, order, 'c')).toEqual(['b', 'e']);
  });
});
