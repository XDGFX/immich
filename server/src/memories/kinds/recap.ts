import { countBy, sortBy, uniqBy } from 'lodash-es';
import type { DateTime } from 'luxon';
import { locationOf } from 'src/memories/familiar-places.js';
import { findTrips } from 'src/memories/kinds/trip.js';
import { MemoryLane, type MemoryKind, type MemoryLibrary, type MemoryPhoto } from 'src/memories/memory-kind.js';
import { formatMonths } from 'src/memories/titles.js';

const YEAR_SHOW_DAYS = 10;
const MAX_PER_DAY = 1;
const MAX_PER_TRIP = 5;
const YEAR_MAX_PER_WEEK = 2;
const YEAR_MIN_PHOTOS = 15;
const SEASON_SHOW_DAYS = 3;
const SEASON_MAX_PER_WEEK = 3;
const SEASON_MIN_PHOTOS = 10;
/** by the month each season ends in; the southern names are half a year round */
const SEASONS: Record<number, { north: string; south: string }> = {
  2: { north: 'winter', south: 'summer' },
  5: { north: 'spring', south: 'autumn' },
  8: { north: 'summer', south: 'winter' },
  11: { north: 'autumn', south: 'spring' },
};
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

const weekOf = ({ takenAt }: MemoryPhoto) => String(Math.floor(takenAt.getTime() / WEEK_MS));

const dayBefore = (target: DateTime<true>) => target.minus({ days: 1 }).toISODate();

const photosBetween = ({ photos }: MemoryLibrary, from: string, to: string) =>
  photos.filter(({ day }) => day >= from && day <= to);

/** Scores a photo from 0 to 2 by how seldom its place and its people, the user aside, appear among `photos`. */
const rarityIn = (photos: MemoryPhoto[], { accountHolderId }: MemoryLibrary) => {
  const othersIn = ({ people }: MemoryPhoto) => people.map(({ id }) => id).filter((id) => id !== accountHolderId);
  const places = countBy(photos, ({ city }) => city);
  const people = countBy(photos.flatMap((photo) => othersIn(photo)));
  const rarity = (count: number) => 1 - count / photos.length;
  return (photo: MemoryPhoto) =>
    (photo.city ? rarity(places[photo.city]) : 0) + Math.max(0, ...othersIn(photo).map((id) => rarity(people[id])));
};

/** Keeps the best photos of each day, week and trip, so that none of them can fill the card. */
const spreadOut = (
  library: MemoryLibrary,
  photos: MemoryPhoto[],
  maxPerWeek: number,
  prefer: (photo: MemoryPhoto) => number,
) => {
  const trips = new Map(findTrips(library).flatMap((trip, index) => trip.map(({ id }) => [id, index] as const)));
  const kept = new Set<MemoryPhoto>();
  const counts = new Map<string, number>();
  const ranked = sortBy(
    photos,
    ({ isVideo }) => isVideo,
    ({ isFavorite }) => !isFavorite,
    ({ rating }) => -(rating ?? 0),
    (photo) => -prefer(photo),
  );
  for (const photo of ranked) {
    const trip = trips.get(photo.id);
    const limits: [group: string, max: number][] = [
      [`day:${photo.day}`, MAX_PER_DAY],
      [`week:${weekOf(photo)}`, maxPerWeek],
    ];
    if (trip !== undefined) {
      limits.push([`trip:${trip}`, MAX_PER_TRIP]);
    }
    if (limits.some(([group, max]) => (counts.get(group) ?? 0) >= max)) {
      continue;
    }
    kept.add(photo);
    for (const [group] of limits) {
      counts.set(group, (counts.get(group) ?? 0) + 1);
    }
  }
  return photos.filter((photo) => kept.has(photo));
};

const selectionOf = (library: MemoryLibrary, from: string, to: string, maxPerWeek: number) => {
  const photos = photosBetween(library, from, to);
  const prefer = rarityIn(photos, library);
  return { photos: spreadOut(library, photos, maxPerWeek, prefer), pick: { groupBy: weekOf, prefer } };
};

const countStills = (photos: MemoryPhoto[]) => photos.filter(({ isVideo }) => !isVideo).length;

export const yearRecap: MemoryKind = {
  name: 'year_recap',
  lane: MemoryLane.Recap,
  repeatAfterDays: 300,
  daysAhead: 0,

  generate({ library, target }) {
    if (target.month !== 12 || target.day !== 27) {
      return [];
    }

    const from = `${target.year}-01-01`;
    return [
      {
        key: `year_recap:${target.year}`,
        title: `Your ${target.year}`,
        ...selectionOf(library, from, dayBefore(target), YEAR_MAX_PER_WEEK),
        showDays: YEAR_SHOW_DAYS,
        memoryAt: new Date(`${from}T00:00:00.000Z`),
        rank: { significance: 1, relevance: 1, surprise: 0 },
      },
    ];
  },

  passes: ({ photos }) => countStills(photos) >= YEAR_MIN_PHOTOS,
};

type Hemisphere = 'north' | 'south';

const hemisphereOf = (photo: MemoryPhoto): Hemisphere => (photo.latitude! < 0 ? 'south' : 'north');

/** Where most weeks with a located photo were spent; if none or a tie, where the last one not away from home was. */
const mainHemisphere = ({ photos, familiarPlaces }: MemoryLibrary, from: string, to: string) => {
  const located = photos.filter((photo) => photo.day <= to && locationOf(photo));
  const weeks = uniqBy(
    located.filter(({ day }) => day >= from),
    (photo) => `${weekOf(photo)}:${hemisphereOf(photo)}`,
  );
  const { north = 0, south = 0 } = countBy(weeks, hemisphereOf);
  if (north !== south) {
    return north > south ? 'north' : 'south';
  }
  const lastAtHome = located.findLast((photo) => !familiarPlaces.isAway(photo));
  return lastAtHome && hemisphereOf(lastAtHome);
};

export const seasonRecap: MemoryKind = {
  name: 'season_recap',
  lane: MemoryLane.Recap,
  repeatAfterDays: 300,
  daysAhead: 0,

  generate({ library, target }) {
    const end = target.plus({ days: SEASON_SHOW_DAYS - 1 });
    const names = SEASONS[end.month];
    if (!names || end.day !== end.daysInMonth) {
      return [];
    }

    const start = end.startOf('month').minus({ months: 2 });
    const from = start.toISODate();
    const to = dayBefore(target);
    const hemisphere = mainHemisphere(library, from, to);
    const months = formatMonths(from, end.toISODate());
    return [
      {
        key: `season_recap:${start.toFormat('yyyy-MM')}`,
        title: hemisphere ? `Your ${names[hemisphere]}` : months,
        subtitle: hemisphere && months,
        ...selectionOf(library, from, to, SEASON_MAX_PER_WEEK),
        showDays: SEASON_SHOW_DAYS,
        memoryAt: start.toJSDate(),
        rank: { significance: 0.8, relevance: 1, surprise: 0 },
      },
    ];
  },

  passes: ({ photos }) => countStills(photos) >= SEASON_MIN_PHOTOS,
};
