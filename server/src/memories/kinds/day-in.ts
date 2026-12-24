import { groupBy, sortBy, uniqBy } from 'lodash-es';
import { findAlbumEvents } from 'src/memories/album-events.js';
import { anniversaryRank, isAnniversary } from 'src/memories/anniversary.js';
import { claimedDays, occasionDay, toRanges } from 'src/memories/days.js';
import { distanceKm, locationOf, type Point } from 'src/memories/familiar-places.js';
import { findTrips } from 'src/memories/kinds/trip.js';
import { MemoryLane, type MemoryKind, type MemoryLibrary, type MemoryPhoto } from 'src/memories/memory-kind.js';
import { formatDay, mainPlace } from 'src/memories/titles.js';

const SHOW_DAYS = 3;
const MIN_PHOTOS = 30;
const PLACE_KM = 2;
/** a place with photos on more days than this is not a rare one */
const MAX_DAYS_SEEN = 3;
const CELLS_PER_DEGREE = 50;

type Burst = { day: string; photos: MemoryPhoto[] };

const cellOf = ({ latitude, longitude }: Point) =>
  `${Math.floor(latitude * CELLS_PER_DEGREE)}:${Math.floor(longitude * CELLS_PER_DEGREE)}`;

/** The spot within reach of the most photos, tried from one photo in each cell. */
const findSpot = (photos: MemoryPhoto[]) => {
  const spots = uniqBy(
    photos.map((photo) => locationOf(photo)!),
    (point) => cellOf(point),
  ).map((point) => ({
    point,
    photos: photos.filter((photo) => distanceKm(point, locationOf(photo)!) <= PLACE_KM),
  }));
  return sortBy(spots, ({ photos }) => -photos.length)[0];
};

const findBursts = (library: MemoryLibrary): Burst[] => {
  const located = library.photos.filter((photo) => locationOf(photo));
  const seen = uniqBy(located, (photo) => `${occasionDay(photo)}:${cellOf(locationOf(photo)!)}`).map((photo) => ({
    day: occasionDay(photo),
    point: locationOf(photo)!,
  }));
  const days = groupBy(library.photos, (photo) => occasionDay(photo));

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
    const there = new Set(spot.photos);
    const [first, last] = [spot.photos[0].takenAt, spot.photos.at(-1)!.takenAt];
    bursts.push({
      day,
      photos: days[day].filter(
        (photo) =>
          there.has(photo) || (photo.isCamera && !locationOf(photo) && photo.takenAt >= first && photo.takenAt <= last),
      ),
    });
  }
  return bursts;
};

const burstsPerLibrary = new WeakMap<MemoryLibrary, Burst[]>();

/** Days with many photos in a rare place that are neither part of a trip nor named by an album. */
const findUnnamedBursts = (library: MemoryLibrary) => {
  let bursts = burstsPerLibrary.get(library);
  if (!bursts) {
    const trips = new Set(findTrips(library).flat());
    const named = findAlbumEvents(library).days;
    bursts = findBursts(library).filter(
      ({ photos }) =>
        photos.every((photo) => !trips.has(photo)) && claimedDays(library, photos).every((day) => !named.has(day)),
    );
    burstsPerLibrary.set(library, bursts);
  }
  return bursts;
};

export const dayIn: MemoryKind = {
  name: 'day_in',
  lane: MemoryLane.EventOrTrip,
  repeatAfterDays: 300,

  generate({ library, target }) {
    return findUnnamedBursts(library)
      .filter(({ day }) => isAnniversary(day, target))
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
          memoryAt: new Date(`${day}T00:00:00.000Z`),
          covers: toRanges(claimedDays(library, photos)),
          rank: anniversaryRank(day, target, 0.7),
        };
      });
  },

  passes: ({ photos }) => photos.some(({ isVideo }) => !isVideo),
};
