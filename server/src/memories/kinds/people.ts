import { uniqBy } from 'lodash-es';
import { yearOf } from 'src/memories/anniversary.js';
import {
  MemoryLane,
  RANDOM_PICK_REPEAT_DAYS,
  type MemoryCandidate,
  type MemoryKind,
  type MemoryLibrary,
  type MemoryPhoto,
} from 'src/memories/memory-kind.js';
import { formatYears } from 'src/memories/titles.js';

const SHOW_DAYS = 3;
const MIN_PHOTOS = 100;
const MIN_YEARS = 4;
const MIN_DAYS_TOGETHER = 10;
const MAX_PHOTOS = 20;
const MAX_PER_YEAR = 2;
/** share of the picture from which a face counts as large */
const LARGE_FACE = 0.1;
/** beside 3 for a favourite */
const LARGE_FACE_WEIGHT = 2;

type Person = { id: string; name: string; photos: MemoryPhoto[] };

const dayOf = ({ day }: MemoryPhoto) => day;
const yearKey = ({ day }: MemoryPhoto) => day.slice(0, 4);
const countBy = (photos: MemoryPhoto[], groupOf: (photo: MemoryPhoto) => string) =>
  new Set(photos.map((photo) => groupOf(photo))).size;

const isOften = (photos: MemoryPhoto[]) =>
  uniqBy(photos, ({ id, duplicateId }) => duplicateId ?? id).length >= MIN_PHOTOS;

const peoplePerLibrary = new WeakMap<MemoryLibrary, Person[]>();

/** Everyone in the library's stills. */
const findPeople = (library: MemoryLibrary) => {
  let people = peoplePerLibrary.get(library);
  if (!people) {
    const byId = new Map<string, Person>();
    for (const photo of library.photos) {
      for (const { id, name } of photo.isVideo ? [] : photo.people) {
        const person = byId.get(id) ?? { id, name, photos: [] };
        person.photos.push(photo);
        byId.set(id, person);
      }
    }
    people = byId.values().toArray();
    peoplePerLibrary.set(library, people);
  }
  return people;
};

/** Prefers photos in which the smallest of these faces is large. */
const preferFaces =
  (ids: (string | undefined)[]) =>
  ({ people }: MemoryPhoto) => {
    const areas = people.filter(({ id }) => ids.includes(id)).map(({ faceArea }) => faceArea);
    return LARGE_FACE_WEIGHT * Math.min(1, Math.min(...areas) / LARGE_FACE);
  };

const cardOf = (photos: MemoryPhoto[]) =>
  ({
    subtitle: formatYears(photos.map(({ day }) => yearOf(day))),
    photos,
    showDays: SHOW_DAYS,
    memoryAt: photos.at(-1)!.takenAt,
    rank: { significance: 0.6, relevance: 0.5, surprise: 0.5 },
  }) satisfies Partial<MemoryCandidate>;

export const throughTheYears: MemoryKind = {
  name: 'through_the_years',
  lane: MemoryLane.RandomPick,
  repeatAfterDays: RANDOM_PICK_REPEAT_DAYS,

  generate({ library }) {
    return findPeople(library).map(({ id, name, photos }) => ({
      ...cardOf(photos),
      key: `through_the_years:${id}`,
      personId: id,
      title: `${id === library.accountHolderId ? 'You' : name} through the years`,
      pick: {
        limit: MAX_PHOTOS,
        groupBy: yearKey,
        atMost: [
          { count: 1, groupBy: dayOf },
          // with more years than this, the second photos of some would take the places of others
          { count: countBy(photos, yearKey) * MAX_PER_YEAR <= MAX_PHOTOS ? MAX_PER_YEAR : 1, groupBy: yearKey },
        ],
        prefer: preferFaces([id]),
      },
    }));
  },

  passes: ({ photos }) => isOften(photos) && countBy(photos, yearKey) >= MIN_YEARS,
};

export const youTwo: MemoryKind = {
  name: 'you_two',
  lane: MemoryLane.RandomPick,
  repeatAfterDays: RANDOM_PICK_REPEAT_DAYS,

  generate({ library }) {
    const { accountHolderId } = library;
    if (!accountHolderId) {
      return [];
    }

    return findPeople(library)
      .filter(({ id, photos }) => id !== accountHolderId && isOften(photos))
      .map(({ id, name, photos }) => ({
        id,
        name,
        photos: photos.filter(({ people }) => people.length === 2 && people.some(({ id }) => id === accountHolderId)),
      }))
      .filter(({ photos }) => photos.length > 0)
      .map(({ id, name, photos }) => ({
        ...cardOf(photos),
        key: `you_two:${id}`,
        personId: id,
        title: `You and ${name}`,
        pick: {
          limit: MAX_PHOTOS,
          groupBy: dayOf,
          atMost: [{ count: 1, groupBy: dayOf }],
          prefer: preferFaces([id, accountHolderId]),
        },
      }));
  },

  passes: ({ photos }) => countBy(photos, dayOf) >= MIN_DAYS_TOGETHER,
};
