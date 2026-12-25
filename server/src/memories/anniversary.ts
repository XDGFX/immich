import type { DateTime } from 'luxon';
import { addDays, addYears, daysBetween, yearOf } from 'src/memories/days.js';
import type { DayRange, MemoryCandidate } from 'src/memories/memory-kind.js';
import { isLeapDayObserved } from 'src/utils/date.js';

/** Whether `target` is an anniversary of `day` in a later year. A leap day falls on 28 February in other years. */
export const isAnniversary = (day: string, target: DateTime<true>) => {
  if (yearOf(day) >= target.year) {
    return false;
  }
  const monthDay = day.slice(5);
  return monthDay === target.toISODate().slice(5) || (monthDay === '02-29' && isLeapDayObserved(target));
};

/** Days from `target` to the nearest time of year of any of these days, whether past or to come. */
export const daysOutOfSeason = (covers: DayRange[], target: DateTime<true>) => {
  const day = target.toISODate();
  return Math.min(
    ...covers.flatMap(({ from, to }) =>
      [-1, 0, 1].map((years) => {
        const start = addYears(from, target.year + years - yearOf(from));
        const end = addDays(start, daysBetween(from, to));
        return Math.max(0, daysBetween(day, start), daysBetween(end, day));
      }),
    ),
  );
};

/** Round anniversaries matter more, and older memories surprise more. */
export const anniversaryRank = (day: string, target: DateTime<true>, significance: number): MemoryCandidate['rank'] => {
  const years = target.year - yearOf(day);
  return { significance, relevance: years % 5 === 0 ? 1 : 0.6, surprise: Math.min(1, years / 10) };
};
