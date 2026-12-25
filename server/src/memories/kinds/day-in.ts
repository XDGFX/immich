import { groupBy, sortBy, uniqBy } from 'lodash-es';
import { findAlbumEvents } from 'src/memories/album-events.js';
import { anniversaryRank, isAnniversary } from 'src/memories/anniversary.js';
import { claimedDays, dateOf, occasionDay, toRanges } from 'src/memories/days.js';
import { cellOf, distanceKm, locationOf } from 'src/memories/familiar-places.js';
import { findTrips } from 'src/memories/kinds/trip.js';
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
import { formatDay, mainPlace } from 'src/memories/titles.js';
import { withUnlocated } from 'src/memories/unlocated.js';

const SHOW_DAYS = 3;
const MIN_PHOTOS = 30;
const PLACE_KM = 2;
/** a place with photos on more days than this is not a rare one */
const MAX_DAYS_SEEN = 3;
const CELLS_PER_DEGREE = 50;

type Burst = { day: string; photos: MemoryPhoto[] };

/** The spot within reach of the most photos, tried from one photo in each cell. */
const findSpot = (photos: MemoryPhoto[]) => {
  const spots = uniqBy(
    photos.map((photo) => locationOf(photo)!),
    (point) => cellOf(point, CELLS_PER_DEGREE).key,
  ).map((point) => ({
    point,
    photos: photos.filter((photo) => distanceKm(point, locationOf(photo)!) <= PLACE_KM),
  }));
  return sortBy(spots, ({ photos }) => -photos.length)[0];
};

const findBursts = (library: MemoryLibrary): Burst[] => {
  const located = library.photos.filter((photo) => locationOf(photo));
  const seen = uniqBy(
    located,
    (photo) => `${occasionDay(photo)}:${cellOf(locationOf(photo)!, CELLS_PER_DEGREE).key}`,
  ).map((photo) => ({
    day: occasionDay(photo),
    point: locationOf(photo)!,
  }));

  const bursts: Burst[] = [];
  for (const [day, photos] of Object.entries(groupBy(located, (photo) => occasionDay(photo)))) {
    if (photos.length < MIN_PHOTOS) {
      continue;
    }
    const spot = findSpot(photos);
    if (spot.photos.length < MIN_PHOTOS) {
      continue;
    }
    const daysSeen = new Set(
      seen.filter(({ point }) => distanceKm(point, spot.point) <= PLACE_KM).map(({ day }) => day),
    );
    if (daysSeen.size > MAX_DAYS_SEEN) {
      continue;
    }
    bursts.push({ day, photos: withUnlocated(spot.photos, library.photos) });
  }
  return bursts;
};

/** Days with many photos in a rare place that are neither part of a trip nor named by an album. */
const findUnnamedBursts = perLibrary((library) => {
  const trips = new Set(findTrips(library).flat());
  const named = findAlbumEvents(library).days;
  return findBursts(library).filter(
    ({ photos }) =>
      photos.every((photo) => !trips.has(photo)) && claimedDays(library, photos).every((day) => !named.has(day)),
  );
});

/** A card for each such day that `isDue`. */
export const dayInCards = ({ library, target }: MemoryContext, isDue: (day: string) => boolean): MemoryCandidate[] =>
  findUnnamedBursts(library)
    .filter(({ day }) => isDue(day))
    .flatMap(({ day, photos }) => {
      const place = mainPlace(photos);
      if (!place) {
        return [];
      }
      return {
        key: `day_in:${day}`,
        title: `A day in ${place}`,
        subtitle: formatDay(day),
        photos,
        showDays: SHOW_DAYS,
        memoryAt: dateOf(day),
        covers: toRanges(claimedDays(library, photos)),
        rank: anniversaryRank(day, target, 0.7),
      };
    });

export const dayIn: MemoryKind = {
  name: 'day_in',
  lane: MemoryLane.EventOrTrip,
  repeatAfterDays: YEARLY_REPEAT_DAYS,

  generate: (context) => dayInCards(context, (day) => isAnniversary(day, context.target)),
};
