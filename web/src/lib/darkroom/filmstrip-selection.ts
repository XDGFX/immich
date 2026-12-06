// Immich fork: which frames of the filmstrip are selected, as Lightroom's filmstrip picks them. The
// open photo is the sync's source; every other selected frame is a target.

/** What the selection rules read of a frame. */
export type SelectableFrame = {
  id: string;
  isFavorite: boolean;
  isEdited: boolean;
  exifInfo?: { rating?: number | null } | null;
};

export type FilmstripSelection = {
  readonly ids: ReadonlySet<string>;
  /** Where a ⇧-click range starts: the last frame clicked without ⇧. */
  readonly anchor: string | null;
};

export type ClickModifiers = { toggle: boolean; range: boolean };

/** The select menu's choices. */
export const SELECT_PICKS = ['all', 'favourites', 'rated', 'unedited', 'none'] as const;
export type SelectPick = (typeof SELECT_PICKS)[number];

/** "Rated" in the select menu: this many stars or more. */
export const RATED_AT_LEAST = 3;

export const selectOnly = (id: string): FilmstripSelection => ({ ids: new Set([id]), anchor: id });

/**
 * A click on a frame. A plain click selects only that frame, ⌘ toggles it, and ⇧ adds every frame
 * between the anchor and it. `order` is the filmstrip's ids, left to right.
 */
export const clickFrame = (
  selection: FilmstripSelection,
  id: string,
  { toggle, range }: ClickModifiers,
  order: readonly string[],
): FilmstripSelection => {
  if (range) {
    const from = selection.anchor === null ? -1 : order.indexOf(selection.anchor);
    const to = order.indexOf(id);
    if (from === -1 || to === -1) {
      return selectOnly(id);
    }
    const ids = new Set(selection.ids);
    for (const each of order.slice(Math.min(from, to), Math.max(from, to) + 1)) {
      ids.add(each);
    }
    return { ids, anchor: selection.anchor };
  }
  if (toggle) {
    const ids = new Set(selection.ids);
    if (ids.has(id)) {
      ids.delete(id);
    } else {
      ids.add(id);
    }
    return { ids, anchor: id };
  }
  return selectOnly(id);
};

const matches = (frame: SelectableFrame, pick: SelectPick) => {
  switch (pick) {
    case 'all': {
      return true;
    }
    case 'favourites': {
      return frame.isFavorite;
    }
    case 'rated': {
      return (frame.exifInfo?.rating ?? 0) >= RATED_AT_LEAST;
    }
    case 'unedited': {
      return !frame.isEdited;
    }
    case 'none': {
      return false;
    }
  }
};

/**
 * The select menu (and ⌘A for all): the frames that match, with the open photo kept selected so it
 * stays the source. The anchor is left where it was.
 */
export const pickFrames = (
  selection: FilmstripSelection,
  frames: readonly SelectableFrame[],
  pick: SelectPick,
  openId: string,
): FilmstripSelection => ({
  ids: new Set([openId, ...frames.filter((frame) => matches(frame, pick)).map((frame) => frame.id)]),
  anchor: selection.anchor,
});

/** The selection after the filmstrip changed: frames that left it are dropped, the open photo kept. */
export const keepInStrip = (
  selection: FilmstripSelection,
  order: readonly string[],
  openId: string,
): FilmstripSelection => {
  if (!selection.ids.has(openId)) {
    return selectOnly(openId);
  }
  const present = new Set(order);
  const ids = new Set([...selection.ids].filter((id) => id === openId || present.has(id)));
  return ids.size === selection.ids.size ? selection : { ids, anchor: selection.anchor };
};

/** The sync's targets: every selected frame but the open photo, in filmstrip order. */
export const syncTargets = (selection: FilmstripSelection, order: readonly string[], openId: string) =>
  order.filter((id) => id !== openId && selection.ids.has(id));
