import { max, min, pickBy, sumBy } from 'lodash-es';
import type { DateTime } from 'luxon';
import { addDays, daysBetween } from 'src/memories/days.js';
import type { Point } from 'src/memories/familiar-places.js';
import { MemoryLane, type DayRange, type MemoryCandidate, type MemoryKind } from 'src/memories/memory-kind.js';

/** Longer than any kind's repeat gap, so that yearly cards are remembered. */
const KEEP_DAYS = 800;

export type MemoryHistoryEntry = {
  kind: string;
  shownOn: string;
  covers?: DayRange[];
  place?: Point;
  /** the card made then, which the user may have deleted since */
  memoryId?: string;
  /** last day on show; only random picks have it, for their daily limit */
  randomUntil?: string;
  /** the photos shown; only random picks have them, to know a card again when its key has changed */
  randomPhotos?: string[];
};

/** When each card last appeared, by its key. */
export type MemoryHistory = Record<string, MemoryHistoryEntry>;

export const historyEntry = (
  { name, lane }: MemoryKind,
  { covers, place, showDays }: MemoryCandidate,
  shownOn: string,
  assetIds: string[],
): MemoryHistoryEntry => ({
  kind: name,
  shownOn,
  covers,
  place,
  ...(lane === MemoryLane.RandomPick && { randomUntil: addDays(shownOn, showDays - 1), randomPhotos: assetIds }),
});

export const pruneHistory = (history: MemoryHistory, target: DateTime<true>): MemoryHistory =>
  pickBy(history, ({ shownOn }) => daysBetween(shownOn, target.toISODate()) <= KEEP_DAYS);

const lengthOf = ({ from, to }: DayRange) => Math.max(0, daysBetween(from, to) + 1);

const countDays = (ranges: DayRange[]) => sumBy(ranges, (range) => lengthOf(range));

const countShared = (a: DayRange[], b: DayRange[]) =>
  sumBy(a, (one) =>
    sumBy(b, (other) => lengthOf({ from: max([one.from, other.from])!, to: min([one.to, other.to])! })),
  );

/** Whether two cards are about the same days, though later uploads may have added some to one of them. */
export const isSameDays = (a: DayRange[] = [], b: DayRange[] = []) =>
  countShared(a, b) * 2 > Math.min(countDays(a), countDays(b));

/** Whether a card already made this time round is about the days that `candidate` puts a name to. */
export const isAlreadyAbout = (
  entry: MemoryHistoryEntry,
  { covers = [] }: MemoryCandidate,
  { renames, repeatAfterDays }: MemoryKind,
  day: string,
) => {
  if (
    !entry.covers ||
    !renames?.some((name) => name === entry.kind) ||
    daysBetween(entry.shownOn, day) >= repeatAfterDays
  ) {
    return false;
  }
  return countShared(entry.covers, covers) * 2 > countDays(entry.covers);
};
