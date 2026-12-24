import { groupBy, uniq } from 'lodash-es';
import { findAlbumEvents } from 'src/memories/album-events.js';
import { anniversaryRank, isAnniversary } from 'src/memories/anniversary.js';
import { daysBetween } from 'src/memories/days.js';
import { locationOf } from 'src/memories/familiar-places.js';
import { MemoryLane, type MemoryKind, type MemoryLibrary, type MemoryPhoto } from 'src/memories/memory-kind.js';
import { formatDuration, formatMonths, mainPlace } from 'src/memories/titles.js';

const MIN_DAYS = 2;
const MIN_PHOTOS = 15;
const MAX_DAYS = 14;
const SHOW_DAYS = 3;
/** a longer silence between photos away from home ends the trip */
const MAX_GAP_DAYS = 4;
const PLACE_LEVELS = ['country', 'state', 'city'] as const;

type PlaceLevel = (typeof PLACE_LEVELS)[number];

const daysOf = (photos: MemoryPhoto[]) => uniq(photos.map(({ day }) => day));
const lengthOf = (photos: MemoryPhoto[]) => daysBetween(photos[0].day, photos.at(-1)!.day) + 1;
const isTrip = (photos: MemoryPhoto[]) => photos.length >= MIN_PHOTOS && daysOf(photos).length >= MIN_DAYS;

/** Every unbroken stay away from home, with the camera photos taken during it that have no location. */
const findStays = ({ photos, familiarPlaces }: MemoryLibrary) => {
  const stays: { first: MemoryPhoto; last: MemoryPhoto; after?: Date; before?: Date }[] = [];
  let current: (typeof stays)[number] | undefined;
  let lastFamiliar: Date | undefined;
  for (const photo of photos) {
    if (!locationOf(photo)) {
      continue;
    }
    if (!familiarPlaces.isAway(photo)) {
      if (current) {
        current.before = photo.takenAt;
        current = undefined;
      }
      lastFamiliar = photo.takenAt;
      continue;
    }
    if (current && daysBetween(current.last.day, photo.day) <= MAX_GAP_DAYS) {
      current.last = photo;
      continue;
    }
    current = { first: photo, last: photo, after: lastFamiliar };
    stays.push(current);
  }

  return stays
    .filter(({ first, last }) => first.day !== last.day)
    .map(({ first, last, after, before }) =>
      photos.filter(
        (photo) =>
          photo.day >= first.day &&
          photo.day <= last.day &&
          (!after || photo.takenAt > after) &&
          (!before || photo.takenAt < before) &&
          (locationOf(photo) || photo.isCamera),
      ),
    );
};

const mostCommon = (names: (string | null)[]) => {
  const groups = Object.entries(groupBy(names.filter((name) => name !== null)));
  return groups.sort(([, a], [, b]) => b.length - a.length)[0]?.[0];
};

/** Cuts a stay where its place changes, folding any part too small for a card into its neighbour. */
const splitAt = (photos: MemoryPhoto[], level: PlaceLevel) => {
  const parts: { place?: string; photos: MemoryPhoto[] }[] = [];
  for (const day of Object.values(groupBy(photos, ({ day }) => day))) {
    const place = mostCommon(day.map((photo) => photo[level]));
    const part = parts.at(-1);
    if (part && (!place || !part.place || part.place === place)) {
      part.place ??= place;
      part.photos.push(...day);
    } else {
      parts.push({ place, photos: [...day] });
    }
  }

  const merged: typeof parts = [];
  for (const part of parts) {
    const previous = merged.at(-1);
    if (previous && (previous.place === part.place || !isTrip(part.photos))) {
      previous.photos.push(...part.photos);
    } else if (previous && !isTrip(previous.photos)) {
      previous.place = part.place;
      previous.photos.push(...part.photos);
    } else {
      merged.push(part);
    }
  }
  return merged.map(({ photos }) => photos);
};

const splitLongStay = (photos: MemoryPhoto[], levels: readonly PlaceLevel[] = PLACE_LEVELS): MemoryPhoto[][] => {
  const [level, ...narrower] = levels;
  if (!level || lengthOf(photos) <= MAX_DAYS) {
    return [photos];
  }
  return splitAt(photos, level).flatMap((part) => splitLongStay(part, narrower));
};

const tripsPerLibrary = new WeakMap<MemoryLibrary, MemoryPhoto[][]>();

/** Worked out once for a library, as every day of a run asks for them. */
export const findTrips = (library: MemoryLibrary) => {
  let trips = tripsPerLibrary.get(library);
  if (!trips) {
    trips = findStays(library)
      .flatMap((stay) => splitLongStay(stay))
      .filter((photos) => isTrip(photos));
    tripsPerLibrary.set(library, trips);
  }
  return trips;
};

const isNamedEvent = (library: MemoryLibrary, photos: MemoryPhoto[]) => {
  const days = daysOf(photos);
  return findAlbumEvents(library).editions.some(
    (edition) => days.filter((day) => edition.days.includes(day)).length * 2 > days.length,
  );
};

export const trip: MemoryKind = {
  name: 'trip',
  lane: MemoryLane.EventOrTrip,
  repeatAfterDays: 300,

  generate({ library, target }) {
    return findTrips(library)
      .filter((photos) => isAnniversary(photos[0].day, target) && !isNamedEvent(library, photos))
      .map((photos) => {
        const [from, to] = [photos[0].day, photos.at(-1)!.day];
        const place = mainPlace(photos);
        const duration = formatDuration(from, to);
        return {
          key: `trip:${from}`,
          title: place ? `${duration} in ${place}` : `${duration} away`,
          subtitle: formatMonths(from, to),
          photos,
          pick: { groupBy: ({ day }) => day },
          showDays: SHOW_DAYS,
          memoryAt: new Date(`${from}T00:00:00.000Z`),
          covers: [{ from, to }],
          rank: anniversaryRank(from, target, Math.min(1, 0.5 + lengthOf(photos) / (2 * MAX_DAYS))),
        };
      });
  },

  passes: ({ photos }) => isTrip(photos),
};
