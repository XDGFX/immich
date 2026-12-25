import { AssetType } from 'src/enum.js';
import { historyEntry, type MemoryHistory } from 'src/memories/history.js';
import { personYear, spotlight, throughTheYears, youTwo } from 'src/memories/kinds/people.js';
import { buildPhotos } from 'src/memories/library.js';
import { RANDOM_PICK_DAYS, type MemoryKind, type MemoryPerson, type MemoryPhoto } from 'src/memories/memory-kind.js';
import { newPhotoPicker } from 'src/memories/photo-picker.js';
import { memoryCards, memoryContext, memoryDay, selectedMemories } from 'test/factories/memory-context.factory.js';
import { memoryPhoto, memoryPhotos } from 'test/factories/memory-photo.factory.js';

const person = (name: string, faceArea = 0.02): MemoryPerson => ({ id: name.toLowerCase(), name, faceArea });
const [alice, bob, me] = [person('Alice'), person('Bob'), person('Robin')];
const known = { accountHolderId: me.id };

const TODAY = '2025-03-04';

/** `count` photos shared out over the years, each on its own day */
const over = (years: number[], count: number, people: MemoryPerson[]) =>
  Array.from({ length: count }, (_, index) => {
    const day = memoryDay(`${years[index % years.length]}-01-05`).plus({ days: Math.floor(index / years.length) * 3 });
    return memoryPhoto(day.set({ hour: 12 }).toISO()!, { people });
  });

type Options = { accountHolderId?: string; history?: MemoryHistory; day?: string };

const select = (kind: MemoryKind, photos: MemoryPhoto[], { history = {}, day = TODAY, ...overrides }: Options = {}) =>
  selectedMemories(kind, memoryContext(day, photos, overrides), history);

const keys = async (...args: Parameters<typeof select>) => {
  const cards = await select(...args);
  return cards.map(({ candidate }) => candidate.key);
};

const remember = (cards: Awaited<ReturnType<typeof select>>): MemoryHistory =>
  Object.fromEntries(
    cards.map(({ kind, candidate, picked }) => [candidate.key, historyEntry(kind, candidate, TODAY, picked.assetIds)]),
  );

const renamed = (photos: MemoryPhoto[], from: MemoryPerson, to: Partial<MemoryPerson>) =>
  photos.map((photo) => ({
    ...photo,
    people: photo.people.map((person) => (person.id === from.id ? { ...person, ...to } : person)),
  }));

const FOUR_YEARS = [2019, 2020, 2022, 2024];

/** Alice in this many shots, each saved as a raw and a JPEG that are not stacked */
const rawAndJpeg = (count: number) => {
  const files = over(FOUR_YEARS, count, []).flatMap(({ id, takenAt }) =>
    ['dng', 'jpg'].map((extension) => ({
      id: `${id}.${extension}`,
      type: AssetType.Image,
      localDateTime: takenAt,
      createdAt: takenAt,
      isFavorite: false,
      software: null,
      originalFileName: `${id}.${extension}`,
      duplicateId: null,
      stackId: null,
      primaryAssetId: null,
      thumbhash: null,
      exposureTime: null,
      make: 'Canon',
      model: null,
      rating: null,
      latitude: null,
      longitude: null,
      city: null,
      state: null,
      country: null,
    })),
  );
  const faces = files.map(({ id }) => ({
    assetId: id,
    personGroupId: 'alice',
    name: 'Alice',
    isHidden: false,
    faceArea: 0.1,
  }));
  return buildPhotos(files, faces);
};

describe('through the years', () => {
  it('should show two photos from each year', async () => {
    const [{ candidate, picked }] = await select(throughTheYears, over(FOUR_YEARS, 100, [alice]));

    expect(candidate).toEqual(
      expect.objectContaining({
        key: 'through_the_years:alice',
        personId: 'alice',
        title: 'Alice through the years',
        showDays: RANDOM_PICK_DAYS,
      }),
    );
    expect(candidate.subtitle).toBe('2019 to 2024');
    expect(picked.photos.map(({ takenAt }) => takenAt.getUTCFullYear())).toEqual(FOUR_YEARS.flatMap((y) => [y, y]));
  });

  it('should find room for every one of many years', async () => {
    const years = Array.from({ length: 14 }, (_, index) => 2011 + index);
    const photos = over(years, 140, [alice]);
    for (const photo of photos) {
      photo.isFavorite = photo.day < '2021';
    }

    const [{ picked }] = await select(throughTheYears, photos);

    expect(new Set(picked.photos.map(({ day }) => day.slice(0, 4))).size).toBe(14);
  });

  it('should need a hundred photos', async () => {
    expect(await keys(throughTheYears, over(FOUR_YEARS, 99, [alice]))).toEqual([]);
    expect(await keys(throughTheYears, over(FOUR_YEARS, 100, [alice]))).toHaveLength(1);
  });

  it('should count neither duplicates nor videos towards them', async () => {
    const photos = over(FOUR_YEARS, 99, [alice]);
    photos[0].duplicateId = 'same';
    const copies = memoryPhotos('2024-06-01', 10, { people: [alice], duplicateId: 'same' });
    const videos = memoryPhotos('2024-07-01', 10, { people: [alice], isVideo: true });

    expect(await keys(throughTheYears, [...photos, ...copies, ...videos])).toEqual([]);
  });

  it('should count a raw and its JPEG as one shot', async () => {
    expect(await keys(throughTheYears, rawAndJpeg(60))).toEqual([]);
    expect(await keys(throughTheYears, rawAndJpeg(100))).toHaveLength(1);
  });

  it('should need four different years', async () => {
    expect(await keys(throughTheYears, over([2020, 2022, 2024], 150, [alice]))).toEqual([]);
  });

  it('should prefer a large face', async () => {
    const photos = over(FOUR_YEARS, 100, [alice]);
    const close = FOUR_YEARS.map((year) => memoryPhoto(`${year}-09-09T12:00`, { people: [person('Alice', 0.2)] }));

    const [{ picked }] = await select(throughTheYears, [...photos, ...close]);

    expect(picked.assetIds).toEqual(expect.arrayContaining(close.map(({ id }) => id)));
  });

  it('should take one photo from a day, however many favourites it has', async () => {
    const party = memoryPhotos('2022-08-08', 30, { people: [alice], isFavorite: true });

    const [{ picked }] = await select(throughTheYears, [...over(FOUR_YEARS, 100, [alice]), ...party]);

    expect(picked.photos.filter(({ day }) => day === '2022-08-08')).toHaveLength(1);
    expect(picked.photos).toHaveLength(8);
  });

  it('should include the user, addressed as such', async () => {
    const photos = over(FOUR_YEARS, 100, [me]);

    const [asUser] = await select(throughTheYears, photos, known);
    const [asStranger] = await select(throughTheYears, photos);

    expect(asUser.candidate.title).toBe('You through the years');
    expect(asStranger.candidate.title).toBe('Robin through the years');
    expect(asUser.candidate.key).toBe(asStranger.candidate.key);
  });
});

describe('you two', () => {
  const together = over(FOUR_YEARS, 100, [me, alice]);

  it('should show the user with one other person', async () => {
    const [{ candidate, picked }] = await select(youTwo, together, known);

    expect(candidate).toEqual(
      expect.objectContaining({
        key: 'you_two:alice',
        personId: 'alice',
        title: 'You and Alice',
        subtitle: '2019 to 2024',
        showDays: RANDOM_PICK_DAYS,
      }),
    );
    expect(picked.photos).toHaveLength(20);
  });

  it('should make nothing when the user is not known', async () => {
    expect(await keys(youTwo, together)).toEqual([]);
  });

  it('should leave out photos with anyone else, or without the user', async () => {
    const pairs = together.slice(0, 40);
    const others = [...over([2021], 40, [me, alice, bob]), ...over([2023], 40, [alice])];

    const [{ candidate }] = await select(youTwo, [...pairs, ...others], known);

    expect(new Set(candidate.photos.map(({ id }) => id))).toEqual(new Set(pairs.map(({ id }) => id)));
  });

  it('should need a hundred photos of the other person, and ten days together', async () => {
    const alone = over([2021], 95, [alice]);

    expect(await keys(youTwo, [...together.slice(0, 10), ...alone.slice(0, 89)], known)).toEqual([]);
    expect(await keys(youTwo, [...together.slice(0, 9), ...alone], known)).toEqual([]);
    expect(await keys(youTwo, [...together.slice(0, 10), ...alone.slice(0, 90)], known)).toHaveLength(1);
  });

  it('should prefer photos in which both faces are large', async () => {
    const mixed = together.map((photo, index) => ({
      ...photo,
      people: [person('Robin', Math.floor(index / 4) % 2 ? 0.2 : 0.01), person('Alice', 0.2)],
    }));

    const [{ picked }] = await select(youTwo, mixed, known);

    expect(picked.photos.every(({ people }) => people[0].faceArea === 0.2)).toBe(true);
  });
});

describe('a card already shown', () => {
  it.each([
    ['through the years', throughTheYears, over(FOUR_YEARS, 120, [alice]), {}],
    ['you two', youTwo, over(FOUR_YEARS, 120, [me, alice]), known],
  ])('should not come back when the person is renamed (%s)', async (_, kind, photos, options) => {
    const history = remember(await select(kind, photos, options));

    const after = renamed(photos, alice, { name: 'Alicia' });

    expect(await keys(kind, after, { ...options, history, day: '2025-04-04' })).toEqual([]);
    const [later] = await select(kind, after, { ...options, history, day: '2025-12-04' });
    expect(later.candidate.title).toContain('Alicia');
  });

  it.each([
    ['through the years', throughTheYears, [alice], [bob], {}],
    ['you two', youTwo, [me, alice], [me, bob], known],
  ])('should not come back when the person is merged into another (%s)', async (_, kind, shown, target, options) => {
    const [before, others] = [over(FOUR_YEARS, 120, shown), over([2017, 2018], 50, target)];
    const history = remember(await select(kind, [...before, ...others], options));
    expect(Object.keys(history)).toHaveLength(1);

    const after = [...renamed(before, alice, { id: bob.id, name: bob.name }), ...others];

    expect(await keys(kind, after, { ...options, history, day: '2025-04-04' })).toEqual([]);
    expect(await keys(kind, after, { ...options, history, day: '2025-12-04' })).toHaveLength(1);
  });

  it('should not hold back someone else who is often in the same photos', async () => {
    const photos = over(FOUR_YEARS, 120, [alice, bob]);
    const [first] = await select(throughTheYears, photos);
    const history = remember([first]);

    const next = await keys(throughTheYears, photos, { history, day: '2025-04-04' });

    expect([first.candidate.key, ...next].sort()).toEqual(['through_the_years:alice', 'through_the_years:bob']);
  });

  it('should make way for "you two" once a merge settles who the user is', async () => {
    const twin = { ...me, id: 'twin' };
    const photos = [...over(FOUR_YEARS, 60, [me, alice]), ...over(FOUR_YEARS, 60, [twin, alice])];

    expect(await keys(youTwo, photos)).toEqual([]);
    expect(await keys(youTwo, renamed(photos, twin, { id: me.id }), known)).toEqual(['you_two:alice']);
  });
});

describe('spotlight', () => {
  it('should be for anyone with a name, but not for the user', async () => {
    const photos = [...over(FOUR_YEARS, 8, [alice, me]), ...over([2024], 7, [bob])];

    const cards = await select(spotlight, photos, known);

    expect(cards.map(({ candidate }) => candidate.title)).toEqual(['Spotlight on Alice']);
    expect(cards[0].picked.photos).toHaveLength(8);
  });

  it('should count days and not photos', async () => {
    const party = memoryPhotos('2022-08-08', 30, { people: [alice] });

    expect(await keys(spotlight, [...over(FOUR_YEARS, 6, [alice]), ...party])).toEqual([]);
    expect(await keys(spotlight, [...over(FOUR_YEARS, 7, [alice]), ...party])).toHaveLength(1);
  });
});

it('should show the person large rather than small in a finer picture', async () => {
  const portraits = over([2020], 10, [person('Alice', 0.2)]);
  const views = portraits.map((photo) =>
    memoryPhoto(new Date(photo.takenAt.getTime() + 60 * 60 * 1000).toISOString().slice(0, 16), {
      people: [person('Alice', 0.002)],
    }),
  );
  const isView = new Set(views.map(({ id }) => id));
  const picker = newPhotoPicker(
    (ids) =>
      Promise.resolve(
        new Map(ids.map((id, index) => [id, [isView.has(id) ? 2 : 1, ...ids.map((_, at) => (at === index ? 9 : 0))]])),
      ),
    undefined,
    () => Promise.resolve({ scorerFor: () => Promise.resolve(([appeal]) => appeal) }),
  );

  const [{ picked }] = await selectedMemories(spotlight, memoryContext(TODAY, [...portraits, ...views], { picker }));

  expect(picked.assetIds).toEqual(portraits.map(({ id }) => id));
});

describe('person year', () => {
  it('should be about one earlier year with ten days or more', async () => {
    const photos = [...over([2021], 9, [alice]), ...over([2022], 10, [alice, me]), ...over([2025], 15, [alice])];

    const cards = await memoryCards(personYear, memoryContext(TODAY, photos, known));

    expect(cards.map(({ title }) => title).toSorted()).toEqual(['Alice in 2022', 'You in 2022']);
  });
});

it('should leave photos that may show a hidden person out of every card about people', async () => {
  const doubtful = over(FOUR_YEARS, 160, [me, alice]).map((photo) => ({ ...photo, mayShowHidden: true }));

  for (const kind of [throughTheYears, youTwo, spotlight, personYear]) {
    await expect(select(kind, doubtful, known)).resolves.toEqual([]);
  }
});
