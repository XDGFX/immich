import { addDays } from 'src/memories/days.js';
import { lookingBack } from 'src/memories/kinds/looking-back.js';
import { trip } from 'src/memories/kinds/trip.js';
import type { MemoryAlbum, MemoryPhoto } from 'src/memories/memory-kind.js';
import { APART_DAYS } from 'src/memories/select-memories.js';
import { daysFrom, memoryCards, memoryContext, runNights } from 'test/factories/memory-context.factory.js';
import { livingAt, memoryAlbum, memoryPhotos, places } from 'test/factories/memory-photo.factory.js';

/** Fridays, as a photo from home would split a trip */
const home = livingAt(places.oslo, '2018-01-05', '2020-12-31');
const inPorto = daysFrom('2019-06-10', 4).flatMap((day) => memoryPhotos(day, 12, places.porto));

const titles = async (photos: MemoryPhoto[], albums: MemoryAlbum[] = []) => {
  const cards = await memoryCards(lookingBack, memoryContext('2025-12-10', [...home, ...photos], { albums }));
  return cards.map(({ title, subtitle }) => [title, subtitle]);
};

const during = async (from: string, count: number) => {
  const context = memoryContext(from, [...home, ...inPorto]);
  const shown = await runNights(daysFrom(from, count), () => [trip, lookingBack], { context });
  const { trip: trips, looking_back: others } = Object.groupBy(shown, ({ kind }) => kind);
  return { trips: trips!, others: others! };
};

describe('looking back', () => {
  it('should name a trip by its place, at any time of year', async () => {
    expect(await titles(inPorto)).toEqual([['Trip to Porto', 'June 2019']]);
  });

  it('should have the days an album names, and days out', async () => {
    const party = memoryPhotos('2020-02-01', 12, places.oslo);
    const dayOut = memoryPhotos('2019-08-03', 30, places.voss, { minutes: 10 });

    expect(await titles([...party, ...dayOut], [memoryAlbum('Harbour Party', party)])).toEqual([
      ['Harbour Party', '1 February 2020'],
      ['A day in Voss', '3 August 2019'],
    ]);
  });

  it('should leave out a trip with little to show', async () => {
    const thin = ['2019-06-10', '2019-06-11'].flatMap((day) => memoryPhotos(day, 8, places.porto, { minutes: 0.2 }));

    expect(await titles(thin)).toEqual([]);
  });

  describe('beside the anniversary of a trip', () => {
    it('should keep well away from it, before and after', async () => {
      const { trips, others } = await during('2025-01-01', 365);

      expect(trips.map(({ from }) => from)).toEqual(['2025-06-10']);
      expect(others.some(({ from }) => from < '2025-06-10')).toBe(true);
      expect(others.some(({ from }) => from > '2025-06-10')).toBe(true);
      for (const { from } of others) {
        expect(from <= addDays('2025-06-10', -APART_DAYS) || from >= addDays('2025-06-13', APART_DAYS)).toBe(true);
      }
    });

    it('should show other photos', async () => {
      const { trips, others } = await during('2025-05-01', 150);

      expect(others[0].assetIds.filter((id) => trips[0].assetIds.includes(id))).toEqual([]);
    });
  });
});
