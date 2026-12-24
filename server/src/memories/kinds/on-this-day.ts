import { groupBy } from 'lodash-es';
import { findAlbumEvents } from 'src/memories/album-events.js';
import { anniversaryRank, isAnniversary, yearOf } from 'src/memories/anniversary.js';
import { locationOf } from 'src/memories/familiar-places.js';
import { MemoryLane, type MemoryKind, type MemoryLibrary, type MemoryPhoto } from 'src/memories/memory-kind.js';
import { formatDay, mainPerson, mainPlace } from 'src/memories/titles.js';

const MIN_MOMENTS = 4;

const isDayAway = (photos: MemoryPhoto[], { familiarPlaces }: MemoryLibrary) => {
  const located = photos.filter((photo) => locationOf(photo));
  return located.length > 0 && located.filter((photo) => familiarPlaces.isAway(photo)).length * 2 >= located.length;
};

const titleOf = (day: string, photos: MemoryPhoto[], library: MemoryLibrary) => {
  const isAway = isDayAway(photos, library);
  const place = mainPlace(photos);
  const person = mainPerson(photos, library);
  const isFew = photos.length < MIN_MOMENTS;

  if (place && person && isAway) {
    return person.share >= 0.5
      ? `${place} with ${person.name}`
      : isFew
        ? `${place}, ${yearOf(day)}`
        : `A day in ${place}`;
  }

  const name = isAway ? place : (person?.name ?? place);
  if (!name) {
    return;
  }
  return isFew ? `${name}, ${yearOf(day)}` : `A day ${name === person?.name ? 'with' : 'in'} ${name}`;
};

const significanceOf = (photos: MemoryPhoto[], library: MemoryLibrary) => {
  if (isDayAway(photos, library)) {
    return 0.8;
  }
  if (photos.some(({ isFavorite }) => isFavorite)) {
    return 0.6;
  }
  return mainPerson(photos, library) ? 0.5 : 0.3;
};

export const onThisDay: MemoryKind = {
  name: 'on_this_day',
  lane: MemoryLane.OnThisDay,
  repeatAfterDays: 300,
  yieldsToCover: true,

  generate({ library, target }) {
    const named = findAlbumEvents(library).days;
    const days = groupBy(
      library.photos.filter(({ day }) => isAnniversary(day, target) && !named.has(day)),
      ({ day }) => day,
    );

    return Object.entries(days).map(([day, photos]) => {
      const title = titleOf(day, photos, library);
      return {
        key: `on_this_day:${day}`,
        title: title ?? formatDay(day),
        subtitle: title && formatDay(day),
        photos,
        showDays: 1,
        memoryAt: new Date(`${day}T00:00:00.000Z`),
        covers: [{ from: day, to: day }],
        rank: anniversaryRank(day, target, significanceOf(photos, library)),
      };
    });
  },

  async passes({ photos }, { library, picker }) {
    if (photos.some(({ isFavorite }) => isFavorite) || mainPerson(photos, library) || isDayAway(photos, library)) {
      return true;
    }
    // a saved picture is in the library only for who is in it, and nobody but the user is in these
    const moments = await picker.moments(photos.filter((photo) => photo.isCamera || locationOf(photo)));
    return moments.length >= MIN_MOMENTS;
  },
};
