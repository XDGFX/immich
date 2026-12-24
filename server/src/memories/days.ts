import { groupBy, uniq } from 'lodash-es';
import { DateTime } from 'luxon';
import type { DayRange, MemoryLibrary, MemoryPhoto } from 'src/memories/memory-kind.js';

/** Photos taken before this hour belong to the evening before. */
const NIGHT_ENDS_HOUR = 5;

export const addDays = (day: string, days: number) =>
  DateTime.fromISO(day, { zone: 'utc' }).plus({ days }).toISODate()!;

export const daysBetween = (from: string, to: string) =>
  Math.round(DateTime.fromISO(to, { zone: 'utc' }).diff(DateTime.fromISO(from, { zone: 'utc' }), 'days').days);

/** The day a photo belongs to when a night counts as part of the day it follows. */
export const occasionDay = ({ takenAt }: Pick<MemoryPhoto, 'takenAt'>) =>
  new Date(takenAt.getTime() - NIGHT_ENDS_HOUR * 60 * 60 * 1000).toISOString().slice(0, 10);

/** Joins days into unbroken ranges. */
export const toRanges = (days: string[]) => {
  const ranges: DayRange[] = [];
  for (const day of uniq(days).sort()) {
    const last = ranges.at(-1);
    if (last && daysBetween(last.to, day) === 1) {
      last.to = day;
    } else {
      ranges.push({ from: day, to: day });
    }
  }
  return ranges;
};

const daysPerLibrary = new WeakMap<MemoryLibrary, Record<string, MemoryPhoto[]>>();

/**
The days these photos speak for: those on which most of the library's photos fall between the first and the last of
them. A few chosen photos of a day out can speak for all of it, but an evening's dinner doesn't.
*/
export const claimedDays = (library: MemoryLibrary, photos: MemoryPhoto[]) => {
  let perDay = daysPerLibrary.get(library);
  if (!perDay) {
    perDay = groupBy(library.photos, ({ day }) => day);
    daysPerLibrary.set(library, perDay);
  }

  return Object.entries(groupBy(photos, ({ day }) => day))
    .filter(([day, claiming]) => {
      const times = claiming.map(({ takenAt }) => takenAt.getTime());
      const [first, last] = [Math.min(...times), Math.max(...times)];
      const during = perDay[day].filter(({ takenAt }) => takenAt.getTime() >= first && takenAt.getTime() <= last);
      return during.length * 2 >= perDay[day].length;
    })
    .map(([day]) => day);
};
