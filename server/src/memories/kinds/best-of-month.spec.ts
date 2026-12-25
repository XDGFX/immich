import { bestOfMonth } from 'src/memories/kinds/best-of-month.js';
import type { MemoryPhoto } from 'src/memories/memory-kind.js';
import { daysFrom, memoryCards, memoryContext, selectedMemories } from 'test/factories/memory-context.factory.js';
import { livingAt, memoryPhotos, places } from 'test/factories/memory-photo.factory.js';

/** Sundays, as a photo from home would split a trip */
const home = livingAt(places.oslo, '2018-01-07', '2020-12-31');
const alice = { id: 'alice', name: 'Alice', faceArea: 0.1 };

/** `perDay` photos on each of some days from the 3rd of June 2019 */
const inJune = (days: number, perDay: number, overrides: Partial<MemoryPhoto> = places.oslo) =>
  daysFrom('2019-06-03', days).flatMap((day) => memoryPhotos(day, perDay, overrides));

const contextWith = (photos: MemoryPhoto[], day = '2025-12-10') => memoryContext(day, [...home, ...photos]);

const titles = async (...args: Parameters<typeof contextWith>) => {
  const cards = await memoryCards(bestOfMonth, contextWith(...args));
  return cards.map(({ title }) => title);
};

describe('best of month', () => {
  it('should be made of favourites, good ratings, people and days away', async () => {
    const ordinary = inJune(20, 3);
    const photos = [
      ...memoryPhotos('2019-06-03', 3, { isFavorite: true }),
      ...memoryPhotos('2019-06-05', 3, { rating: 4 }),
      ...memoryPhotos('2019-06-07', 3, { people: [alice] }),
      ...memoryPhotos('2019-06-09', 3, places.bergen),
      ...memoryPhotos('2019-06-12', 3, { isFavorite: true }),
    ];

    const [{ candidate, picked }] = await selectedMemories(bestOfMonth, contextWith([...ordinary, ...photos]));

    expect(candidate.title).toBe('The best of June 2019');
    expect(candidate.photos.map(({ id }) => id).toSorted()).toEqual(photos.map(({ id }) => id).toSorted());
    expect(picked.photos).toHaveLength(10);
  });

  it('should not be made of ordinary days near home', async () => {
    expect(await titles(inJune(25, 8))).toEqual([]);
  });

  it('should not be one trip under another name', async () => {
    const trip = inJune(6, 8, places.porto);
    const favourites = memoryPhotos('2019-06-25', 2, { isFavorite: true });

    expect(await titles(trip)).toEqual([]);
    expect(await titles([...trip, ...favourites])).toEqual(['The best of June 2019']);
  });

  it('should wait for the next year', async () => {
    const photos = inJune(10, 2, { isFavorite: true });

    expect(await titles(photos, '2019-12-10')).toEqual([]);
    expect(await titles(photos, '2020-01-10')).toHaveLength(1);
  });
});
