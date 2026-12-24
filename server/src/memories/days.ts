import { groupBy, uniq } from 'lodash-es';
import { DateTime } from 'luxon';
import type { DayRange, MemoryLibrary, MemoryPhoto } from 'src/memories/memory-kind.js';
import { perLibrary } from 'src/memories/per-library.js';

/** Photos taken before this hour belong to the evening before. */
const NIGHT_ENDS_HOUR = 5;
const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;

const parse = (day: string) => DateTime.fromISO(day, { zone: 'utc' }) as DateTime<true>;

export const yearOf = (day: string) => Number(day.slice(0, 4));

/** Midnight UTC at the start of the day. */
export const dateOf = (day: string) => parse(day).toJSDate();

export const addDays = (day: string, days: number) =>
  new Date(Date.parse(day) + days * DAY_MS).toISOString().slice(0, 10);

export const addYears = (day: string, years: number) => parse(day).plus({ years }).toISODate();

export const yearBefore = (day: string) => addYears(day, -1);

export const daysBetween = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / DAY_MS;

export const daysOf = (photos: MemoryPhoto[]) => uniq(photos.map(({ day }) => day));

/** The Saturday of the weekend the day is part of, if it is. */
export const weekendOf = (day: string) => {
  const { weekday } = parse(day);
  return weekday >= 6 ? addDays(day, 6 - weekday) : undefined;
};

/** Counts weeks from the epoch, so they start on a Thursday. */
export const weekOf = ({ takenAt }: Pick<MemoryPhoto, 'takenAt'>) => Math.floor(takenAt.getTime() / WEEK_MS);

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

const photosPerDay = perLibrary(({ photos }) => groupBy(photos, ({ day }) => day));

/**
The days these photos speak for: those on which most of the library's photos fall between the first and the last of
them. A few chosen photos of a day out can speak for all of it, but an evening's dinner doesn't.
*/
export const claimedDays = (library: MemoryLibrary, photos: MemoryPhoto[]) => {
  const perDay = photosPerDay(library);
  return Object.entries(groupBy(photos, ({ day }) => day))
    .filter(([day, claiming]) => {
      const times = claiming.map(({ takenAt }) => takenAt.getTime());
      const [first, last] = [Math.min(...times), Math.max(...times)];
      const during = perDay[day].filter(({ takenAt }) => takenAt.getTime() >= first && takenAt.getTime() <= last);
      return during.length * 2 >= perDay[day].length;
    })
    .map(([day]) => day);
};
