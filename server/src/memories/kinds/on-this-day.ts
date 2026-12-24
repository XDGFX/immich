import { groupBy } from 'lodash-es';
import { findAlbumEvents } from 'src/memories/album-events.js';
import { anniversaryRank, isAnniversary } from 'src/memories/anniversary.js';
import { dateOf } from 'src/memories/days.js';
import { locationOf } from 'src/memories/familiar-places.js';
import { findStays } from 'src/memories/kinds/trip.js';
import {
  MemoryLane,
  YEARLY_REPEAT_DAYS,
  type MemoryKind,
  type MemoryLibrary,
  type MemoryPhoto,
} from 'src/memories/memory-kind.js';
import { perLibrary } from 'src/memories/per-library.js';
import { stillsOf } from 'src/memories/stills.js';
import { formatDay, mainPerson, mainPlace } from 'src/memories/titles.js';

const findPhotosAway = perLibrary((library) => new Set(findStays(library).flat()));

/** A day with no location is taken as spent near home, unless it falls within a stay away. */
const isDayAway = (photos: MemoryPhoto[], library: MemoryLibrary) => {
  const located = photos.filter((photo) => locationOf(photo));
  if (located.length === 0) {
    const photosAway = findPhotosAway(library);
    return photos.some((photo) => photosAway.has(photo));
  }
  return located.filter((photo) => library.familiarPlaces.isAway(photo)).length * 2 >= located.length;
};

const titleOf = (
  day: string,
  photos: MemoryPhoto[],
  library: MemoryLibrary,
): { title: string; personId?: string } | undefined => {
  const isAway = isDayAway(photos, library);
  const place = mainPlace(photos);
  const person = mainPerson(photos, library);

  if (isAway && place && person && person.share >= 0.5) {
    return { title: `${place} with ${person.name}`, personId: person.id };
  }
  if (person && (!isAway || !place)) {
    return { title: `A day with ${person.name}`, personId: person.id };
  }
  return place ? { title: `A day in ${place}` } : undefined;
};

const significanceOf = (photos: MemoryPhoto[], library: MemoryLibrary) => {
  if (isDayAway(photos, library)) {
    return 0.8;
  }
  return photos.some(({ isFavorite }) => isFavorite) ? 0.6 : 0.5;
};

export const onThisDay: MemoryKind = {
  name: 'on_this_day',
  lane: MemoryLane.OnThisDay,
  repeatAfterDays: YEARLY_REPEAT_DAYS,
  yieldsToCover: true,

  generate({ library, target }) {
    const inAlbums = findAlbumEvents(library).days;
    const days = groupBy(
      library.photos.filter(({ day }) => isAnniversary(day, target) && !inAlbums.has(day)),
      ({ day }) => day,
    );

    return Object.entries(days).map(([day, photos]) => {
      const named = titleOf(day, photos, library);
      return {
        key: `on_this_day:${day}`,
        title: named?.title ?? formatDay(day),
        subtitle: named && formatDay(day),
        personId: named?.personId,
        photos,
        // the card would leave out a favourite video without enough photos beside it
        minPhotos: stillsOf(photos).some(({ isFavorite }) => isFavorite) ? 1 : undefined,
        showDays: 1,
        memoryAt: dateOf(day),
        covers: [{ from: day, to: day }],
        rank: anniversaryRank(day, target, significanceOf(photos, library)),
      };
    });
  },

  passes: ({ photos }, { library }) =>
    photos.some(({ isFavorite }) => isFavorite) || !!mainPerson(photos, library) || isDayAway(photos, library),
};
