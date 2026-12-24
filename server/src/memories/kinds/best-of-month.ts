import { groupBy, sumBy } from 'lodash-es';
import { DateTime } from 'luxon';
import { yearOf } from 'src/memories/days.js';
import { findStays, findTrips } from 'src/memories/kinds/trip.js';
import {
  MemoryLane,
  RANDOM_PICK_DAYS,
  RANDOM_PICK_REPEAT_DAYS,
  type MemoryKind,
  type MemoryLibrary,
  type MemoryPhoto,
} from 'src/memories/memory-kind.js';
import { perLibrary } from 'src/memories/per-library.js';
import { countShowable } from 'src/memories/photo-picker.js';
import { stillsOf } from 'src/memories/stills.js';
import { formatMonths, mainPerson } from 'src/memories/titles.js';

const MIN_PHOTOS = 10;
const MAX_PER_DAY = 2;
/** fewer than the card needs, so that a month is never one trip under another name */
const MAX_PER_TRIP = 8;

/** Photos with something to them: an ordinary day near home has none. */
const findHighlights = (library: MemoryLibrary) => {
  const away = new Set(findStays(library).flat());
  return stillsOf(library.photos).filter(
    (photo) =>
      photo.isFavorite ||
      (photo.rating ?? 0) >= 4 ||
      away.has(photo) ||
      library.familiarPlaces.isAway(photo) ||
      !!mainPerson([photo], library),
  );
};

/** The most that a card within the limits for each day and trip could show. */
const countWithinLimits = (photos: MemoryPhoto[], tripOf: (photo: MemoryPhoto) => string) => {
  const days = Object.values(groupBy(photos, ({ day }) => day)).map((photos) => ({
    trip: tripOf(photos[0]),
    count: Math.min(MAX_PER_DAY, countShowable(photos)),
  }));
  return sumBy(Object.values(groupBy(days, ({ trip }) => trip)), (days) =>
    Math.min(
      MAX_PER_TRIP,
      sumBy(days, ({ count }) => count),
    ),
  );
};

const findMonths = perLibrary((library) => {
  const trips = new Map(findTrips(library).flatMap((trip, index) => trip.map(({ id }) => [id, `trip:${index}`])));
  const tripOf = ({ id, day }: MemoryPhoto) => trips.get(id) ?? day;
  return Object.entries(groupBy(findHighlights(library), ({ day }) => day.slice(0, 7))).map(([month, photos]) => ({
    month,
    photos,
    tripOf,
    isEnough: countWithinLimits(photos, tripOf) >= MIN_PHOTOS,
  }));
});

/** The best of one month of an earlier year. */
export const bestOfMonth: MemoryKind = {
  name: 'best_of_month',
  lane: MemoryLane.RandomPick,
  repeatAfterDays: RANDOM_PICK_REPEAT_DAYS,
  minPhotos: MIN_PHOTOS,

  generate({ library, target }) {
    return findMonths(library)
      .filter(({ month, isEnough }) => isEnough && yearOf(month) < target.year)
      .map(({ month, photos, tripOf }) => {
        const start = DateTime.fromISO(`${month}-01`, { zone: 'utc' }) as DateTime<true>;
        const [from, to] = [start.toISODate(), start.endOf('month').toISODate()];
        return {
          key: `best_of_month:${month}`,
          title: `The best of ${formatMonths(from, to)}`,
          photos,
          pick: {
            groupBy: ({ day }) => day,
            atMost: [
              { count: MAX_PER_DAY, groupBy: ({ day }) => day },
              { count: MAX_PER_TRIP, groupBy: tripOf },
            ],
          },
          showDays: RANDOM_PICK_DAYS,
          memoryAt: start.toJSDate(),
          covers: [{ from, to }],
          rank: { significance: 0.5, relevance: 0.5, surprise: 0.5 },
        };
      });
  },
};
