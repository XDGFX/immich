import { pickBy } from 'lodash-es';
import type { DateTime } from 'luxon';
import { daysBetween } from 'src/memories/days.js';
import type { Point } from 'src/memories/familiar-places.js';
import type { DayRange } from 'src/memories/memory-kind.js';

/** Longer than any kind's repeat gap, so that yearly cards are remembered. */
const KEEP_DAYS = 800;

export type MemoryHistoryEntry = { kind: string; shownOn: string; covers?: DayRange; place?: Point };

/** When each card last appeared, by its key. */
export type MemoryHistory = Record<string, MemoryHistoryEntry>;

export const pruneHistory = (history: MemoryHistory, target: DateTime<true>): MemoryHistory =>
  pickBy(history, ({ shownOn }) => daysBetween(shownOn, target.toISODate()) <= KEEP_DAYS);
