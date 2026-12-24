import { onThisDay } from 'src/memories/kinds/on-this-day.js';
import type { MemoryPhoto } from 'src/memories/memory-kind.js';
import { memoryContext } from 'test/factories/memory-context.factory.js';
import { livingAt, memoryAlbum, memoryPhoto, memoryPhotos, places } from 'test/factories/memory-photo.factory.js';

const alice = { id: 'alice', name: 'Alice', faceArea: 0.1 };
const home = livingAt(places.oslo, '2018-01-01', '2020-12-31').filter(({ day }) => !day.endsWith('-03-05'));

const cards = async (photos: MemoryPhoto[], overrides = {}, day = '2025-03-05') => {
  const context = memoryContext(day, [...home, ...photos], overrides);
  const candidates = await onThisDay.generate(context);
  const passing = [];
  for (const candidate of candidates) {
    if (await onThisDay.passes(candidate, context)) {
      passing.push(candidate);
    }
  }
  return passing;
};

describe('on this day', () => {
  it('should skip a dull day', async () => {
    expect(await cards(memoryPhotos('2019-03-05', 3, places.oslo))).toHaveLength(0);
  });

  it('should pass a day with four distinct moments', async () => {
    expect(await cards(memoryPhotos('2019-03-05', 4, places.oslo))).toHaveLength(1);
  });

  it('should not count one busy moment as several', async () => {
    expect(await cards(memoryPhotos('2019-03-05', 12, places.oslo, { minutes: 1 }))).toHaveLength(0);
  });

  it.each([
    ['a favourite', { ...places.oslo, isFavorite: true }],
    ['a named person', { ...places.oslo, people: [alice] }],
    ['a day away from home', places.bergen],
  ])('should pass a quiet day with %s', async (_, overrides) => {
    expect(await cards([memoryPhoto('2019-03-05T12:00', overrides)])).toHaveLength(1);
  });

  it('should make one card for each past year, and none for this year', async () => {
    const photos = ['2019-03-05', '2020-03-05', '2025-03-05'].flatMap((day) => memoryPhotos(day, 4, places.oslo));

    const result = await cards(photos);

    expect(result.map(({ key }) => key)).toEqual(['on_this_day:2019-03-05', 'on_this_day:2020-03-05']);
    expect(result.map(({ showDays }) => showDays)).toEqual([1, 1]);
  });

  it('should show a leap day on 28 February in other years', async () => {
    const photos = memoryPhotos('2020-02-29', 4, places.oslo);

    expect(await cards(photos, {}, '2025-02-28')).toHaveLength(1);
    expect(await cards(photos, {}, '2024-02-28')).toHaveLength(0);
  });

  it.each([
    ['the place', memoryPhotos('2019-03-05', 5, places.bergen), 'A day in Bergen', '5 March 2019'],
    [
      'the person, at home',
      memoryPhotos('2019-03-05', 5, { ...places.oslo, people: [alice] }),
      'A day with Alice',
      '5 March 2019',
      'alice',
    ],
    [
      'both, away',
      memoryPhotos('2019-03-05', 5, { ...places.bergen, people: [alice] }),
      'Bergen with Alice',
      '5 March 2019',
      'alice',
    ],
    ['plainly, for a few photos', memoryPhotos('2019-03-05', 2, places.bergen), 'Bergen, 2019', '5 March 2019'],
    ['the date, with neither', memoryPhotos('2019-03-05', 5), '5 March 2019', undefined],
  ])('should name %s', async (_, photos, title, subtitle, personId?: string) => {
    const [card] = await cards(photos);
    expect(card).toEqual(expect.objectContaining({ title, subtitle }));
    expect(card.personId).toBe(personId);
  });

  it('should stay quiet about a day that an album names, on any anniversary of it', async () => {
    const photos = memoryPhotos('2019-03-05', 12, places.oslo);
    const later = memoryPhotos('2021-03-09', 12, places.oslo);
    const library = memoryContext('2025-03-05', [...photos, ...later], {
      albums: [memoryAlbum('Lantern Fair 2019', photos), memoryAlbum('Lantern Fair 2021', later)],
    }).library;

    expect(await cards(photos)).toHaveLength(1);
    expect(await cards(photos, { library })).toHaveLength(0);
  });

  describe("with the account holder's face", () => {
    const me = { id: 'me', name: 'Robin', faceArea: 0.3 };
    const known = { accountHolderId: 'me' };

    it.each([
      ['taken with a camera', {}],
      ['saved from elsewhere', { isCamera: false, latitude: null, longitude: null }],
    ])('should not pass a day on photos of them %s', async (_, overrides) => {
      const quiet = memoryPhotos('2019-03-05', 3, { ...places.oslo, people: [me], ...overrides });

      expect(await cards(quiet, known)).toHaveLength(0);
      expect(await cards(quiet)).toHaveLength(1);
    });

    it('should not count saved pictures kept only for their face as moments', async () => {
      const saved = memoryPhotos('2019-03-05', 6, { isCamera: false, people: [me] });

      expect(await cards(saved, known)).toHaveLength(0);
      expect(await cards(memoryPhotos('2019-03-05', 4, { people: [me] }), known)).toHaveLength(1);
    });

    it('should pass a quiet day with someone else in it, and name them', async () => {
      const photos = [
        ...memoryPhotos('2019-03-05', 2, { ...places.oslo, people: [me] }),
        memoryPhoto('2019-03-05T15:00', { ...places.oslo, people: [me, alice] }),
      ];

      expect(await cards(photos, known)).toEqual([expect.objectContaining({ title: 'Alice, 2019' })]);
    });

    it.each([
      ['at home', places.oslo, 'A day in Oslo'],
      ['away', places.bergen, 'A day in Bergen'],
    ])('should title a day %s without them', async (_, place, title) => {
      const photos = memoryPhotos('2019-03-05', 5, { ...place, people: [me] });

      expect(await cards(photos, known)).toEqual([expect.objectContaining({ title })]);
    });

    it('should rank a day as if they were not in it', async () => {
      const [withMe] = await cards(memoryPhotos('2019-03-05', 5, { ...places.oslo, people: [me] }), known);
      const [without] = await cards(memoryPhotos('2019-03-05', 5, places.oslo), known);
      const [withAlice] = await cards(memoryPhotos('2019-03-05', 5, { ...places.oslo, people: [me, alice] }), known);

      expect(withMe.rank).toEqual(without.rank);
      expect(withAlice.rank.significance).toBeGreaterThan(withMe.rank.significance);
    });
  });
});
