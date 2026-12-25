import { groupBy } from 'lodash-es';
import { findAlbumEvents } from 'src/memories/album-events.js';
import { anniversaryRank, isAnniversary } from 'src/memories/anniversary.js';
import { dateOf, daysBetween, daysOf } from 'src/memories/days.js';
import { locationOf } from 'src/memories/familiar-places.js';
import {
  MemoryLane,
  YEARLY_REPEAT_DAYS,
  type MemoryCandidate,
  type MemoryContext,
  type MemoryKind,
  type MemoryLibrary,
  type MemoryPhoto,
} from 'src/memories/memory-kind.js';
import { perLibrary } from 'src/memories/per-library.js';
import { countShowable } from 'src/memories/photo-picker.js';
import { formatDuration, formatMonths, mainPlace, type PlaceLevel } from 'src/memories/titles.js';
import { withUnlocated } from 'src/memories/unlocated.js';

const MIN_DAYS = 2;
const MIN_PHOTOS_TAKEN = 15;
/** what is left for the card once bursts and most videos are gone */
const MIN_PHOTOS = 8;
const MAX_DAYS = 14;
const SHOW_DAYS = 3;
/** a longer silence between photos away from home ends the trip */
const MAX_GAP_DAYS = 4;
const PLACE_LEVELS: PlaceLevel[] = ['country', 'state', 'city'];

const lengthOf = (photos: MemoryPhoto[]) => daysBetween(photos[0].day, photos.at(-1)!.day) + 1;
const isTrip = (photos: MemoryPhoto[]) =>
  photos.length >= MIN_PHOTOS_TAKEN && countShowable(photos) >= MIN_PHOTOS && daysOf(photos).length >= MIN_DAYS;

/** Every unbroken stay away from home of more than a day, however few its photos. */
export const findStays = perLibrary(({ photos, familiarPlaces }: MemoryLibrary) => {
  const stays: MemoryPhoto[][] = [];
  let current: MemoryPhoto[] | undefined;
  for (const photo of photos) {
    if (!locationOf(photo)) {
      continue;
    }
    if (!familiarPlaces.isAway(photo)) {
      current = undefined;
      continue;
    }
    if (current && daysBetween(current.at(-1)!.day, photo.day) <= MAX_GAP_DAYS) {
      current.push(photo);
      continue;
    }
    current = [photo];
    stays.push(current);
  }

  return stays.filter((stay) => stay[0].day !== stay.at(-1)!.day).map((stay) => withUnlocated(stay, photos));
});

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

export const findTrips = perLibrary((library) =>
  findStays(library)
    .flatMap((stay) => splitLongStay(stay))
    .filter((photos) => isTrip(photos)),
);

const isNamedEvent = (library: MemoryLibrary, photos: MemoryPhoto[]) => {
  const days = daysOf(photos);
  return findAlbumEvents(library).editions.some(
    (edition) => days.filter((day) => edition.days.includes(day)).length * 2 > days.length,
  );
};

/** A card for each trip that `isDue`, going by its first day. */
export const tripCards = ({ library, target }: MemoryContext, isDue: (day: string) => boolean): MemoryCandidate[] =>
  findTrips(library)
    .filter((photos) => isDue(photos[0].day) && !isNamedEvent(library, photos))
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
        memoryAt: dateOf(from),
        covers: [{ from, to }],
        rank: anniversaryRank(from, target, Math.min(1, 0.5 + lengthOf(photos) / (2 * MAX_DAYS))),
      };
    });

export const trip: MemoryKind = {
  name: 'trip',
  lane: MemoryLane.EventOrTrip,
  repeatAfterDays: YEARLY_REPEAT_DAYS,
  minPhotos: MIN_PHOTOS,

  generate: (context) => tripCards(context, (day) => isAnniversary(day, context.target)),
};
