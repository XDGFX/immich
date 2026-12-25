import { groupBy, uniqBy } from 'lodash-es';
import { daysOf, yearOf } from 'src/memories/days.js';
import {
  MemoryLane,
  RANDOM_PICK_DAYS,
  RANDOM_PICK_REPEAT_DAYS,
  type MemoryCandidate,
  type MemoryKind,
  type MemoryPhoto,
} from 'src/memories/memory-kind.js';
import { perLibrary } from 'src/memories/per-library.js';
import { stillsOf } from 'src/memories/stills.js';
import { formatYears } from 'src/memories/titles.js';

const MIN_PHOTOS = 100;
const MIN_YEARS = 4;
const MIN_DAYS_TOGETHER = 10;
const MIN_SPOTLIGHT_DAYS = 8;
const MIN_DAYS_IN_YEAR = 10;
const MAX_PHOTOS = 20;
const MAX_PER_YEAR = 2;
/** share of the picture from which a face counts as large */
const LARGE_FACE = 0.1;
/** beside 3 for a favourite */
const LARGE_FACE_WEIGHT = 2;

type Person = { id: string; name: string; photos: MemoryPhoto[] };

const dayOf = ({ day }: MemoryPhoto) => day;
const yearKey = ({ day }: MemoryPhoto) => String(yearOf(day));
const countYears = (photos: MemoryPhoto[]) => new Set(photos.map(({ day }) => yearOf(day))).size;

const isOften = (photos: MemoryPhoto[]) =>
  uniqBy(photos, ({ id, duplicateId }) => duplicateId ?? id).length >= MIN_PHOTOS;

/** Everyone in the library's stills, without those that may show a hidden person beside them. */
const findPeople = perLibrary(({ photos }) => {
  const byId = new Map<string, Person>();
  const stills = stillsOf(photos).filter(({ mayShowHidden }) => !mayShowHidden);
  for (const photo of stills) {
    for (const { id, name } of photo.people) {
      const person = byId.get(id) ?? { id, name, photos: [] };
      person.photos.push(photo);
      byId.set(id, person);
    }
  }
  return byId.values().toArray();
});

/** Prefers photos in which the smallest of these faces is large. */
const preferFaces =
  (ids: (string | undefined)[]) =>
  ({ people }: MemoryPhoto) => {
    const areas = people.filter(({ id }) => ids.includes(id)).map(({ faceArea }) => faceArea);
    return LARGE_FACE_WEIGHT * Math.min(1, Math.min(...areas) / LARGE_FACE);
  };

/** The best photos of these people, one a day. */
const portraitsOf = (...ids: string[]) => ({
  limit: MAX_PHOTOS,
  groupBy: dayOf,
  atMost: [{ count: 1, groupBy: dayOf }],
  prefer: preferFaces(ids),
});

const cardOf = (photos: MemoryPhoto[]) =>
  ({
    subtitle: formatYears(photos.map(({ day }) => yearOf(day))),
    photos,
    showDays: RANDOM_PICK_DAYS,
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
          { count: countYears(photos) * MAX_PER_YEAR <= MAX_PHOTOS ? MAX_PER_YEAR : 1, groupBy: yearKey },
        ],
        prefer: preferFaces([id]),
      },
    }));
  },

  passes: ({ photos }) => isOften(photos) && countYears(photos) >= MIN_YEARS,
};

export const youTwo: MemoryKind = {
  name: 'you_two',
  lane: MemoryLane.RandomPick,
  repeatAfterDays: RANDOM_PICK_REPEAT_DAYS,
  minPhotos: MIN_DAYS_TOGETHER,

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
      .filter(({ photos }) => daysOf(photos).length >= MIN_DAYS_TOGETHER)
      .map(({ id, name, photos }) => ({
        ...cardOf(photos),
        key: `you_two:${id}`,
        personId: id,
        title: `You and ${name}`,
        pick: portraitsOf(id, accountHolderId),
      }));
  },
};

/** Anyone the user has named, but not the user. */
export const spotlight: MemoryKind = {
  name: 'spotlight',
  lane: MemoryLane.RandomPick,
  repeatAfterDays: RANDOM_PICK_REPEAT_DAYS,
  minPhotos: MIN_SPOTLIGHT_DAYS,

  generate({ library }) {
    return findPeople(library)
      .filter(({ id }) => id !== library.accountHolderId)
      .map(({ id, name, photos }) => ({
        ...cardOf(photos),
        key: `spotlight:${id}`,
        personId: id,
        title: `Spotlight on ${name}`,
        pick: portraitsOf(id),
      }));
  },

  passes: ({ photos }) => daysOf(photos).length >= MIN_SPOTLIGHT_DAYS,
};

/** One person in one earlier year. */
export const personYear: MemoryKind = {
  name: 'person_year',
  lane: MemoryLane.RandomPick,
  repeatAfterDays: RANDOM_PICK_REPEAT_DAYS,
  minPhotos: MIN_DAYS_IN_YEAR,

  generate({ library, target }) {
    return findPeople(library).flatMap(({ id, name, photos }) =>
      Object.entries(groupBy(photos, yearKey))
        .filter(([year]) => Number(year) < target.year)
        .map(([year, photos]) => ({
          ...cardOf(photos),
          key: `person_year:${id}:${year}`,
          personId: id,
          title: `${id === library.accountHolderId ? 'You' : name} in ${year}`,
          subtitle: undefined,
          pick: portraitsOf(id),
        })),
    );
  },

  passes: ({ photos }) => daysOf(photos).length >= MIN_DAYS_IN_YEAR,
};
