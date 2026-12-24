import type { DateTime } from 'luxon';
import type { MemoryCandidate } from 'src/memories/memory-kind.js';
import { isLeapDayObserved } from 'src/utils/date.js';

export const yearOf = (day: string) => Number(day.slice(0, 4));

/** Whether `target` is an anniversary of `day` in a later year. A leap day falls on 28 February in other years. */
export const isAnniversary = (day: string, target: DateTime<true>) => {
  if (yearOf(day) >= target.year) {
    return false;
  }
  const monthDay = day.slice(5);
  return monthDay === target.toFormat('MM-dd') || (monthDay === '02-29' && isLeapDayObserved(target));
};

/** Round anniversaries matter more, and older memories surprise more. */
export const anniversaryRank = (day: string, target: DateTime<true>, significance: number): MemoryCandidate['rank'] => {
  const years = target.year - yearOf(day);
  return { significance, relevance: years % 5 === 0 ? 1 : 0.6, surprise: Math.min(1, years / 10) };
};
