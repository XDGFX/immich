import { pickBy } from 'lodash-es';
import type { DateTime } from 'luxon';
import { addDays, daysBetween } from 'src/memories/days.js';
import type { Point } from 'src/memories/familiar-places.js';
import { MemoryLane, type DayRange, type MemoryCandidate, type MemoryKind } from 'src/memories/memory-kind.js';

/** Longer than any kind's repeat gap, so that yearly cards are remembered. */
const KEEP_DAYS = 800;

export type MemoryHistoryEntry = {
  kind: string;
  shownOn: string;
  covers?: DayRange;
  place?: Point;
  /** last day on show; only random picks have it, for their daily limit */
  randomUntil?: string;
};

/** When each card last appeared, by its key. */
export type MemoryHistory = Record<string, MemoryHistoryEntry>;

export const historyEntry = (
  { name, lane }: MemoryKind,
  { covers, place, showDays }: MemoryCandidate,
  shownOn: string,
): MemoryHistoryEntry => ({
  kind: name,
  shownOn,
  covers,
  place,
  randomUntil: lane === MemoryLane.RandomPick ? addDays(shownOn, showDays - 1) : undefined,
});

export const pruneHistory = (history: MemoryHistory, target: DateTime<true>): MemoryHistory =>
  pickBy(history, ({ shownOn }) => daysBetween(shownOn, target.toISODate()) <= KEEP_DAYS);
