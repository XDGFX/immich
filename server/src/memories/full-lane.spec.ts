import { once, partition, sumBy } from 'lodash-es';
import { MEMORY_MODEL } from 'src/memories/clip-model.js';
import { addDays, addYears, daysBetween } from 'src/memories/days.js';
import { memoryKinds } from 'src/memories/kinds/index.js';
import {
  MemoryLane,
  RANDOM_PICK_REPEAT_DAYS,
  RANDOM_PICK_REST_DAYS,
  type MemoryContext,
  type MemoryPerson,
  type MemoryPhoto,
} from 'src/memories/memory-kind.js';
import { LANE_SIZE } from 'src/memories/select-memories.js';
import { themes } from 'src/memories/themes.js';
import {
  countOnShow,
  daysFrom,
  memoryContext,
  runNights,
  type ShownMemory,
} from 'test/factories/memory-context.factory.js';
import { livingAt, memoryPhotos, places } from 'test/factories/memory-photo.factory.js';

const START = '2026-01-01';
const YEAR = daysFrom(START, 365);
const TRIP_PLACES = [places.porto, places.lisbon, places.madrid, places.bergen];

type Size = { years: number; tripsPerYear: number; photosPerDay: number; people: number; themes: number };

/** Somebody at home in Oslo until the end of 2025, who takes trips, some of the people along, and has some themes. */
const libraryOf = ({ years, tripsPerYear, photosPerDay, people, themes: themeCount }: Size) => {
  const from = addYears(START, -years);
  const friends: MemoryPerson[] = Array.from({ length: people }, (_, index) => ({
    id: `friend ${index}`,
    name: `Friend ${index}`,
    faceArea: 0.05,
  }));

  const photos: MemoryPhoto[] = [];
  const away = new Set<string>();
  for (let trip = 0; trip < years * tripsPerYear; trip++) {
    // a few weeks later each year
    const start = addDays(
      from,
      Math.floor((trip * 365) / tripsPerYear) + ((Math.floor(trip / tripsPerYear) * 17) % 40),
    );
    for (const day of daysFrom(start, 4)) {
      away.add(day);
      photos.push(...memoryPhotos(day, photosPerDay, TRIP_PLACES[trip % TRIP_PLACES.length]));
    }
  }
  const atHome = livingAt(places.oslo, from, addDays(START, -1));
  photos.push(...atHome.filter(({ day }) => !away.has(day)));
  for (const [index, friend] of friends.entries()) {
    for (let day = addDays(from, index * 5); day < START; day = addDays(day, 25 + index * 5)) {
      photos.push(...memoryPhotos(day, 1, { ...places.oslo, people: [friend] }));
    }
  }

  // each theme matches photos spread over the library
  const matchesOf = (title: string) => {
    const index = themes.findIndex((theme) => theme.title === title);
    return index < themeCount ? photos.filter((_, photo) => photo % 60 === index) : [];
  };
  return { photos, matchesOf };
};

const contextOf = (size: Size): MemoryContext => {
  const { photos, matchesOf } = libraryOf(size);
  const stored = new Map<string, unknown>();
  const titleOf = new Map(themes.map(({ prompt, title }) => [JSON.stringify([prompt]), title]));
  return memoryContext(START, photos, {
    clipModel: MEMORY_MODEL,
    repositories: {
      machineLearning: { encodeText: (text: string) => Promise.resolve(JSON.stringify([text])) },
      memory: {
        getEmbeddings: () => Promise.resolve([]),
        getThemeMatches: (_: string, { embedding }: { embedding: string }) =>
          Promise.resolve(matchesOf(titleOf.get(embedding)!).map(({ id }) => ({ assetId: id }))),
      },
      systemMetadata: {
        get: (key: string) => Promise.resolve(stored.get(key)),
        set: (key: string, value: unknown) => Promise.resolve(stored.set(key, value)),
      },
    } as never,
  });
};

const summaryOf = (shown: ShownMemory[]) => {
  const counts = countOnShow(shown, YEAR).toSorted((a, b) => a - b);
  return { least: counts[0], median: counts[Math.floor(counts.length / 2)], most: counts.at(-1)! };
};

const isFiller = ({ lane }: ShownMemory) => lane === MemoryLane.RandomPick;

/** each time a card came back, with the one before */
const returnsOf = (shown: ShownMemory[]) =>
  Object.values(
    Object.groupBy(
      shown.filter((card) => isFiller(card)),
      ({ key }) => key,
    ),
  ).flatMap((cards) => cards!.slice(1).map((card, index) => ({ card, before: cards![index] })));

const LARGE = { years: 10, tripsPerYear: 8, photosPerDay: 12, people: 6, themes: themes.length };
const MEDIUM = { years: 6, tripsPerYear: 5, photosPerDay: 12, people: 4, themes: 12 };
const TINY = { years: 1, tripsPerYear: 1, photosPerDay: 6, people: 1, themes: 0 };

const datedOf = (shown: ShownMemory[]) =>
  shown.filter((card) => !isFiller(card)).map(({ key, from, to, assetIds }) => ({ key, from, to, assetIds }));

describe('a year of cards', { timeout: 30_000 }, () => {
  const largeContext = contextOf(LARGE);
  const largeYear = once(() => runNights(YEAR, () => memoryKinds, { context: largeContext, once: true }));

  it('should keep a large library at five or more every day, changing a little each day', async () => {
    const shown = await largeYear();

    expect(summaryOf(shown)).toEqual({
      least: LANE_SIZE,
      median: LANE_SIZE,
      most: expect.toSatisfy((most) => most <= 8),
    });

    const starts = YEAR.slice(1).map((day) => shown.filter((card) => isFiller(card) && card.from === day).length);
    expect(Math.max(...starts)).toBeLessThanOrEqual(3);
    expect(sumBy(starts) / starts.length).toBeLessThan(1);

    const returns = returnsOf(shown).map(({ card, before }) => ({
      restedFor: daysBetween(before.from, card.from),
      isWorn: card.assetIds.filter((id) => before.assetIds.includes(id)).length * 2 > card.assetIds.length,
    }));
    const [worn, fresh] = partition(returns, ({ isWorn }) => isWorn);
    expect(fresh.length).toBeGreaterThan(0);
    expect(Math.min(...fresh.map(({ restedFor }) => restedFor))).toBeGreaterThanOrEqual(RANDOM_PICK_REPEAT_DAYS);
    expect(Math.min(...worn.map(({ restedFor }) => restedFor))).toBeGreaterThanOrEqual(RANDOM_PICK_REST_DAYS);
  });

  it('should keep the dated cards of a large library as they were without fillers', async () => {
    const datedKinds = memoryKinds.filter(({ lane }) => lane !== MemoryLane.RandomPick);
    const alone = await runNights(YEAR, () => datedKinds, { context: largeContext, once: true });

    expect(datedOf(await largeYear())).toEqual(datedOf(alone));
  });

  it('should keep a medium library at five on most days', async () => {
    const shown = await runNights(YEAR, () => memoryKinds, { context: contextOf(MEDIUM), once: true });

    expect(summaryOf(shown).median).toBe(LANE_SIZE);
    expect(countOnShow(shown, YEAR).filter((count) => count < 3).length).toBeLessThan(YEAR.length / 8);
  });

  it('should show a tiny library what it has, without wearing it out', async () => {
    const shown = await runNights(YEAR, () => memoryKinds, { context: contextOf(TINY), once: true });

    const { most } = summaryOf(shown);
    expect(most).toBeGreaterThan(0);
    expect(most).toBeLessThan(LANE_SIZE);
    const rests = returnsOf(shown).map(({ card, before }) => daysBetween(before.from, card.from));
    expect(rests.length).toBeGreaterThan(0);
    expect(Math.min(...rests)).toBeGreaterThanOrEqual(RANDOM_PICK_REST_DAYS);
  });
});
