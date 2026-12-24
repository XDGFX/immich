import { seasonRecap, yearRecap } from 'src/memories/kinds/recap.js';
import type { MemoryKind, MemoryPhoto } from 'src/memories/memory-kind.js';
import { selectMemories, type SelectedMemory } from 'src/memories/select-memories.js';
import { memoryContext, memoryDay } from 'test/factories/memory-context.factory.js';
import { livingAt, memoryPhotos, places } from 'test/factories/memory-photo.factory.js';

const daysFrom = (from: string, count: number) =>
  Array.from({ length: count }, (_, index) => memoryDay(from).plus({ days: index }).toISODate());

const cards = async (kind: MemoryKind, day: string, photos: MemoryPhoto[], overrides = {}) =>
  selectMemories({
    context: memoryContext(day, photos, overrides),
    kinds: [kind],
    history: {},
    active: [],
    onError: (_, error) => {
      throw error;
    },
  });

/** Every card that would start on one of `count` days in a row. */
const cardsFrom = async (kind: MemoryKind, from: string, count: number, photos: MemoryPhoto[]) => {
  const made: { shownOn: string; card: SelectedMemory }[] = [];
  for (const shownOn of daysFrom(from, count)) {
    for (const card of await cards(kind, shownOn, photos)) {
      made.push({ shownOn, card });
    }
  }
  return made;
};

const photoDays = (card: SelectedMemory) => card.candidate.photos.map(({ day }) => day);

describe('year recap', () => {
  const photos = livingAt(places.oslo, '2024-01-01', '2026-02-28');

  it('should be one card from 27 December to 5 January', async () => {
    const made = await cardsFrom(yearRecap, '2025-12-15', 35, photos);

    expect(made).toEqual([
      {
        shownOn: '2025-12-27',
        card: expect.objectContaining({
          candidate: expect.objectContaining({ key: 'year_recap:2025', title: 'Your 2025', showDays: 10 }),
        }),
      },
    ]);
  });

  it('should cover the year up to the day before it shows', async () => {
    const favourites = ['2025-12-25', '2025-12-26', '2025-12-27'].flatMap((day) =>
      memoryPhotos(day, 1, { ...places.oslo, isFavorite: true }),
    );

    const [card] = await cards(yearRecap, '2025-12-27', [...photos, ...favourites]);

    expect(photoDays(card).at(0)! >= '2025-01-01').toBe(true);
    expect(photoDays(card).at(-1)).toBe('2025-12-26');
  });

  it('should not let a busy day or a trip fill it, even with favourites', async () => {
    const trip = daysFrom('2025-06-02', 12).flatMap((day) =>
      memoryPhotos(day, 10, { ...places.porto, isFavorite: true }),
    );
    const party = memoryPhotos('2025-09-06', 40, { ...places.oslo, isFavorite: true });
    const atHome = photos.filter(({ day }) => day < '2025-06-01' || day > '2025-06-15');

    const [{ picked }] = await cards(yearRecap, '2025-12-27', [...atHome, ...trip, ...party]);

    expect(picked.photos).toHaveLength(20);
    expect(picked.photos.filter(({ city }) => city === 'Porto').length).toBeLessThanOrEqual(5);
    expect(picked.photos.filter(({ day }) => day === '2025-09-06')).toHaveLength(1);
    expect(new Set(picked.photos.map(({ day }) => day.slice(0, 7))).size).toBeGreaterThanOrEqual(10);
  });

  it('should find room for the places and people seen least', async () => {
    const alice = { id: 'alice', name: 'Alice', faceArea: 0.1 };
    const bob = { id: 'bob', name: 'Bob', faceArea: 0.1 };
    const daily = daysFrom('2025-01-01', 350).flatMap((day) =>
      memoryPhotos(day, 1, { ...places.oslo, people: [alice] }),
    );
    const rare = [
      ...memoryPhotos('2025-04-09', 1, { ...places.oslo, people: [bob] }),
      ...memoryPhotos('2025-08-13', 1, { ...places.bergen, people: [alice] }),
    ];

    const [{ picked }] = await cards(yearRecap, '2025-12-27', [...daily, ...rare]);

    expect(picked.assetIds).toEqual(expect.arrayContaining(rare.map(({ id }) => id)));
  });

  it('should not take the user for someone seldom seen', async () => {
    const alice = { id: 'alice', name: 'Alice', faceArea: 0.1 };
    const me = { id: 'me', name: 'Robin', faceArea: 0.1 };
    const daily = daysFrom('2025-01-01', 350).flatMap((day) =>
      memoryPhotos(day, 1, { ...places.oslo, people: [alice] }),
    );
    const [selfie] = memoryPhotos('2025-04-09', 1, { ...places.oslo, people: [me] });

    const [asStranger] = await cards(yearRecap, '2025-12-27', [...daily, selfie]);
    const [asUser] = await cards(yearRecap, '2025-12-27', [...daily, selfie], { accountHolderId: 'me' });

    expect(asStranger.picked.assetIds).toContain(selfie.id);
    expect(asUser.picked.assetIds).not.toContain(selfie.id);
  });

  it('should skip a year with only a few days of photos', async () => {
    const few = photos.filter(({ day }) => day.startsWith('2025')).slice(0, 14);
    const busyDays = few.flatMap(({ day }) => memoryPhotos(day, 10, places.oslo));

    expect(await cards(yearRecap, '2025-12-27', busyDays)).toEqual([]);
  });
});

const sydney = { latitude: -33.87, longitude: 151.21, city: 'Sydney', state: 'New South Wales', country: 'Australia' };

const augustTitles = async (photos: MemoryPhoto[]) => {
  const made = await cards(seasonRecap, '2025-08-29', photos);
  return made.map(({ candidate: { title, subtitle } }) => [title, subtitle]);
};

describe('season recap', () => {
  const unlocated = daysFrom('2025-06-01', 80).flatMap((day) => memoryPhotos(day, 1));

  it.each([
    ['2025-02-26', '2024-12', 'Your winter', 'Your summer', 'December 2024 to February 2025'],
    ['2025-05-29', '2025-03', 'Your spring', 'Your autumn', 'March to May 2025'],
    ['2025-08-29', '2025-06', 'Your summer', 'Your winter', 'June to August 2025'],
    ['2025-11-28', '2025-09', 'Your autumn', 'Your spring', 'September to November 2025'],
    ['2028-02-27', '2027-12', 'Your winter', 'Your summer', 'December 2027 to February 2028'],
  ])('should show for the last three days of a season, from %s', async (shownOn, month, north, south, subtitle) => {
    const start = memoryDay(shownOn).minus({ days: 10 }).toISODate();
    for (const [place, title] of [
      [places.oslo, north],
      [sydney, south],
    ] as const) {
      const made = await cardsFrom(seasonRecap, start, 20, livingAt(place, '2024-01-01', '2028-06-30'));

      expect(made).toEqual([
        {
          shownOn,
          card: expect.objectContaining({
            candidate: expect.objectContaining({ key: `season_recap:${month}`, title, subtitle, showDays: 3 }),
          }),
        },
      ]);
    }
  });

  it('should cover the season up to the day before it shows', async () => {
    const lastDay = memoryPhotos('2025-02-25', 1, { ...places.oslo, isFavorite: true });
    const daily = daysFrom('2024-11-01', 200)
      .filter((day) => day !== '2025-02-25')
      .flatMap((day) => memoryPhotos(day, 1, places.oslo));

    const [card] = await cards(seasonRecap, '2025-02-26', [...daily, ...lastDay]);

    expect(photoDays(card).at(0)! >= '2024-12-01').toBe(true);
    expect(photoDays(card).at(-1)).toBe('2025-02-25');
  });

  it.each([
    ['early in the season', '2025-06-20', 'Your winter'],
    ['late in the season', '2025-08-05', 'Your summer'],
  ])('should name the season for where most of it was spent, after a move %s', async (_, moved, title) => {
    const photos = [
      ...livingAt(places.oslo, '2024-01-01', moved),
      ...livingAt(sydney, memoryDay(moved).plus({ days: 1 }).toISODate(), '2025-08-28'),
    ];

    expect(await augustTitles(photos)).toEqual([[title, 'June to August 2025']]);
  });

  it('should not let a busy holiday outvote the weeks at home', async () => {
    const holiday = daysFrom('2025-07-07', 14).flatMap((day) => memoryPhotos(day, 20, places.porto));
    const home = livingAt(sydney, '2024-01-01', '2025-08-28').filter(
      ({ day }) => day < '2025-07-07' || day > '2025-07-20',
    );

    expect(await augustTitles([...home, ...holiday])).toEqual([['Your winter', 'June to August 2025']]);
  });

  it('should go by the last place at home when the season has no located photos', async () => {
    const photos = [
      ...livingAt(places.oslo, '2023-01-01', '2024-03-31'),
      ...livingAt(sydney, '2024-04-07', '2025-05-10'),
      ...memoryPhotos('2025-05-20', 5, places.porto),
      ...unlocated,
    ];

    expect(await augustTitles(photos)).toEqual([['Your winter', 'June to August 2025']]);
  });

  it('should name only the months when no photo has ever had a location', async () => {
    expect(await augustTitles(unlocated)).toEqual([['June to August 2025', undefined]]);
  });

  it('should skip a sparse season', async () => {
    const busyDays = daysFrom('2025-06-01', 80)
      .filter((_, index) => index % 8 === 0)
      .map((day) => memoryPhotos(day, 10, places.oslo));

    expect(await augustTitles(busyDays.slice(0, 9).flat())).toEqual([]);
    expect(await augustTitles(busyDays.flat())).toHaveLength(1);
  });

  it('should not let one trip fill it', async () => {
    const home = livingAt(places.oslo, '2024-01-01', '2025-08-28').filter(
      ({ day }) => day < '2025-07-07' || day > '2025-07-20',
    );
    const trip = daysFrom('2025-07-07', 14).flatMap((day) =>
      memoryPhotos(day, 10, { ...places.porto, isFavorite: true }),
    );

    const [{ picked }] = await cards(seasonRecap, '2025-08-29', [...home, ...trip]);

    expect(picked.photos.filter(({ city }) => city === 'Porto')).toHaveLength(5);
    expect(picked.photos.filter(({ city }) => city === 'Oslo').length).toBeGreaterThan(5);
  });
});
