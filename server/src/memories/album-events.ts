import { groupBy, sortBy, uniq, uniqBy } from 'lodash-es';
import { readAlbumName, type AlbumName } from 'src/memories/album-names.js';
import { claimedDays, daysBetween, occasionDay } from 'src/memories/days.js';
import type { MemoryAlbum, MemoryLibrary, MemoryPhoto } from 'src/memories/memory-kind.js';
import { countMoments } from 'src/memories/photo-picker.js';

/** share of an album's photos that must be in the burst */
const MIN_SHARE = 0.8;
const MAX_DAYS = 5;
/** counted by the minute, so that one press of the shutter isn't an event */
const MIN_STILLS = 10;
/** quarter-hours with a photo in them, so that a batch taken at a desk isn't one either */
const MIN_MOMENTS = 4;

/** One time an event was held, as photographed and named by the user. */
export type Edition = AlbumName & {
  /** first day, with a night counted as part of the day before */
  from: string;
  photos: MemoryPhoto[];
  /** the days it speaks for */
  days: string[];
};

const MINUTE_MS = 60 * 1000;

const isOccasion = (photos: MemoryPhoto[]) => {
  const stills = photos.filter(({ isCamera, isVideo }) => isCamera && !isVideo);
  const minutes = uniq(stills.map(({ takenAt }) => Math.floor(takenAt.getTime() / MINUTE_MS)));
  return minutes.length >= MIN_STILLS && countMoments(stills) >= MIN_MOMENTS;
};

/** The most photos on days in a row, if that is most of the album and only a few days. */
const findBurst = (photos: MemoryPhoto[]) => {
  const runs: { from: string; to: string; photos: MemoryPhoto[] }[] = [];
  for (const photo of photos) {
    const day = occasionDay(photo);
    const run = runs.at(-1);
    if (run && daysBetween(run.to, day) <= 1) {
      run.to = day;
      run.photos.push(photo);
    } else {
      runs.push({ from: day, to: day, photos: [photo] });
    }
  }

  const [burst] = sortBy(runs, ({ photos }) => -photos.length);
  if (
    burst &&
    burst.photos.length >= MIN_SHARE * photos.length &&
    daysBetween(burst.from, burst.to) < MAX_DAYS &&
    isOccasion(burst.photos)
  ) {
    return burst;
  }
};

const readEdition = (library: MemoryLibrary, album: MemoryAlbum): Edition | undefined => {
  const burst = findBurst(album.photos);
  if (!burst) {
    return;
  }

  const { from, photos } = burst;
  const years = uniq([from, ...photos.map(({ day }) => day)].map((day) => Number(day.slice(0, 4))));
  const places = uniq(photos.flatMap(({ city, state, country }) => [city, state, country])).filter((name) => !!name);
  const name = readAlbumName(album.name, years, places as string[]);
  return name && { ...name, from, photos, days: claimedDays(library, photos) };
};

const shareDays = (a: Edition, b: Edition) => a.photos.some((photo) => b.photos.some(({ day }) => day === photo.day));

const findEditions = (library: MemoryLibrary) => {
  const editions: Edition[] = [];
  const found = library.albums.map((album) => readEdition(library, album)).filter((edition) => !!edition);
  for (const edition of sortBy(found, ({ photos }) => -photos.length)) {
    const same = editions.find((other) => other.key === edition.key && shareDays(other, edition));
    if (same) {
      same.photos = sortBy(
        uniqBy([...same.photos, ...edition.photos], ({ id }) => id),
        ({ takenAt }) => takenAt.getTime(),
      );
      same.from = occasionDay(same.photos[0]);
      same.days = claimedDays(library, same.photos);
      continue;
    }
    const isNamed = editions.some(
      ({ days }) =>
        edition.days.filter((day) => days.includes(day)).length * 2 > Math.min(days.length, edition.days.length),
    );
    if (!isNamed) {
      editions.push(edition);
    }
  }
  return editions;
};

type AlbumEvents = {
  /** the editions of each event, oldest first */
  series: Edition[][];
  editions: Edition[];
  /** every day that an event speaks for */
  days: Set<string>;
};

const eventsPerLibrary = new WeakMap<MemoryLibrary, AlbumEvents>();

/** The events the user named by making an album of them. */
export const findAlbumEvents = (library: MemoryLibrary) => {
  let events = eventsPerLibrary.get(library);
  if (!events) {
    const editions = sortBy(findEditions(library), ({ from }) => from);
    events = {
      series: Object.values(groupBy(editions, ({ key }) => key)),
      editions,
      days: new Set(editions.flatMap(({ days }) => days)),
    };
    eventsPerLibrary.set(library, events);
  }
  return events;
};
