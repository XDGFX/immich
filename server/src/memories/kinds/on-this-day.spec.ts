import { onThisDay } from 'src/memories/kinds/on-this-day.js';
import type { MemoryPhoto } from 'src/memories/memory-kind.js';
import { memoryCards, memoryContext, selectedMemories } from 'test/factories/memory-context.factory.js';
import { livingAt, memoryAlbum, memoryPhoto, memoryPhotos, places } from 'test/factories/memory-photo.factory.js';

const alice = { id: 'alice', name: 'Alice', faceArea: 0.1 };
const liked = { ...places.oslo, isFavorite: true };
const home = livingAt(places.oslo, '2018-01-01', '2020-12-31').filter(({ day }) => !day.endsWith('-03-05'));

const cards = (photos: MemoryPhoto[], overrides = {}, day = '2025-03-05') =>
  memoryCards(onThisDay, memoryContext(day, [...home, ...photos], overrides));

const select = (photos: MemoryPhoto[]) =>
  selectedMemories(onThisDay, memoryContext('2025-03-05', [...home, ...photos]));

/** a trip to Bergen with this day in the middle, `perDay` photos on the days around it */
const tripAround = (day: MemoryPhoto[], perDay = 8) => [
  ...home.filter(({ day }) => day < '2019-03-02' || day > '2019-03-08'),
  ...memoryPhotos('2019-03-04', perDay, places.bergen),
  ...day,
  ...memoryPhotos('2019-03-06', perDay, places.bergen),
];

const cardsOn = (photos: MemoryPhoto[]) => memoryCards(onThisDay, memoryContext('2025-03-05', photos));

describe('on this day', () => {
  it.each([
    ['near home', places.oslo],
    ['with no location', {}],
  ])('should skip a day %s with nobody and no favourite, however busy', async (_, place) => {
    expect(await cards(memoryPhotos('2019-03-05', 12, place))).toEqual([]);
  });

  it.each([
    ['a favourite', { ...places.oslo, isFavorite: true }],
    ['a named person', { ...places.oslo, people: [alice] }],
    ['a day away from home', places.bergen],
  ])('should pass a quiet day with %s', async (_, overrides) => {
    expect(await cards(memoryPhotos('2019-03-05', 4, overrides, { minutes: 2 }))).toHaveLength(1);
  });

  describe('with fewer photos than other cards need', () => {
    const favourite = memoryPhoto('2019-03-05T12:00', { ...places.oslo, isFavorite: true });

    it('should show a favourite, alone or with the rest of its day', async () => {
      const [alone] = await select([favourite]);
      expect(alone.candidate).toMatchObject({ title: 'A day in Oslo', subtitle: '5 March 2019' });
      expect(alone.picked).toMatchObject({ assetIds: [favourite.id], coverAssetId: favourite.id });

      const [withOther] = await select([favourite, memoryPhoto('2019-03-05T15:00', places.oslo)]);
      expect(withOther.picked.photos).toHaveLength(2);
      expect(withOther.picked.coverAssetId).toBe(favourite.id);
    });

    it.each([
      ['a named person', { ...places.oslo, people: [alice] }],
      ['a day away', places.bergen],
      ['a favourite video, which the card would leave out', { ...liked, isVideo: true }],
    ])('should not show %s', async (_, overrides) => {
      expect(
        await select([...memoryPhotos('2019-03-05', 2, places.bergen), memoryPhoto('2019-03-05T15:00', overrides)]),
      ).toEqual([]);
    });
  });

  describe('on a day whose photos have no location', () => {
    it('should count a trip around it as away, even one too short for a card', async () => {
      expect(await cardsOn(tripAround(memoryPhotos('2019-03-05', 4)))).toHaveLength(1);
      expect(await cardsOn(tripAround(memoryPhotos('2019-03-05', 4), 1))).toHaveLength(1);
    });

    it('should not count pictures saved during a trip as away', async () => {
      expect(await cardsOn(tripAround(memoryPhotos('2019-03-05', 4, { isCamera: false })))).toEqual([]);
    });

    it('should still name the person, on a trip', async () => {
      const [card] = await cardsOn(tripAround(memoryPhotos('2019-03-05', 4, { people: [alice] })));

      expect(card).toMatchObject({ title: 'A day with Alice', personId: 'alice' });
    });
  });

  it('should make one card for each past year, and none for this year', async () => {
    const photos = ['2019-03-05', '2020-03-05', '2025-03-05'].flatMap((day) => memoryPhotos(day, 4, liked));

    const result = await cards(photos);

    expect(result.map(({ key }) => key)).toEqual(['on_this_day:2019-03-05', 'on_this_day:2020-03-05']);
    expect(result.map(({ showDays }) => showDays)).toEqual([1, 1]);
  });

  it('should show a leap day on 28 February in other years', async () => {
    const photos = memoryPhotos('2020-02-29', 4, liked);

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
    ['the date, with neither', memoryPhotos('2019-03-05', 5, { isFavorite: true }), '5 March 2019', undefined],
  ])('should name %s', async (_, photos, title, subtitle, personId?: string) => {
    const [card] = await cards(photos);
    expect(card).toEqual(expect.objectContaining({ title, subtitle }));
    expect(card.personId).toBe(personId);
  });

  it('should stay quiet about a day that an album names, on any anniversary of it', async () => {
    const photos = memoryPhotos('2019-03-05', 12, liked);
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
      const quiet = memoryPhotos('2019-03-05', 4, { ...places.oslo, people: [me], ...overrides }, { minutes: 2 });

      expect(await cards(quiet, known)).toHaveLength(0);
      expect(await cards(quiet)).toHaveLength(1);
    });

    it('should pass a quiet day with someone else in it, and name them', async () => {
      const photos = [
        ...memoryPhotos('2019-03-05', 3, { ...places.oslo, people: [me] }, { minutes: 2 }),
        memoryPhoto('2019-03-05T15:00', { ...places.oslo, people: [me, alice] }),
      ];

      expect(await cards(photos, known)).toEqual([expect.objectContaining({ title: 'A day with Alice' })]);
    });

    it.each([
      ['at home', liked, 'A day in Oslo'],
      ['away', places.bergen, 'A day in Bergen'],
    ])('should title a day %s without them', async (_, place, title) => {
      const photos = memoryPhotos('2019-03-05', 5, { ...place, people: [me] });

      expect(await cards(photos, known)).toEqual([expect.objectContaining({ title })]);
    });
  });
});
