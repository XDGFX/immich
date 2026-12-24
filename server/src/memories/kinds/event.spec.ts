import { event } from 'src/memories/kinds/event.js';
import type { MemoryAlbum, MemoryPhoto } from 'src/memories/memory-kind.js';
import { memoryContext } from 'test/factories/memory-context.factory.js';
import { livingAt, memoryAlbum, memoryPhoto, memoryPhotos, places } from 'test/factories/memory-photo.factory.js';

const cards = async (day: string, albums: MemoryAlbum[], others: MemoryPhoto[] = []) =>
  event.generate(memoryContext(day, [...new Set([...albums.flatMap(({ photos }) => photos), ...others])], { albums }));

const ids = (photos: MemoryPhoto[]) => photos.map(({ id }) => id).sort();

const shortVisit = (name: string, count = 5) =>
  memoryAlbum(name, memoryPhotos('2024-08-10', count, {}, { minutes: 4 }));

describe('named events', () => {
  it('should title the anniversary of an album that is one burst of photos', async () => {
    const photos = [...memoryPhotos('2019-08-09', 12), ...memoryPhotos('2019-08-10', 12)];
    const albums = [memoryAlbum('Lantern Fair 2019', photos)];

    expect(await cards('2025-08-09', albums)).toEqual([
      expect.objectContaining({
        key: 'event:lantern fair',
        title: 'Lantern Fair',
        subtitle: '9 August 2019',
        showDays: 3,
        covers: [{ from: '2019-08-09', to: '2019-08-10' }],
      }),
    ]);
    expect(await cards('2025-08-10', albums)).toEqual([]);
    expect(await cards('2019-08-09', albums)).toEqual([]);
  });

  it.each([
    ['five photos over a morning', memoryPhotos('2019-08-09', 5), 1],
    ['four photos over a morning', memoryPhotos('2019-08-09', 4), 0],
    ['ten photos in three quarters of an hour', memoryPhotos('2019-08-09', 10, {}, { minutes: 4.5 }), 0],
    ['bursts of the shutter', memoryPhotos('2019-08-09', 30, {}, { minutes: 0.05 }), 0],
    ['scans of a passport', memoryPhotos('2019-08-09', 6, {}, { minutes: 1 }), 0],
    ['slow scans of a passport', memoryPhotos('2019-08-09', 6, {}, { minutes: 8 }), 0],
    ['pictures saved from elsewhere', memoryPhotos('2019-08-09', 20, { isCamera: false, ...places.oslo }), 0],
    ['videos only', memoryPhotos('2019-08-09', 20, { isVideo: true }), 0],
    ['five days', ['05', '06', '07', '08', '09'].flatMap((day) => memoryPhotos(`2019-08-${day}`, 3)), 1],
    ['six days', ['04', '05', '06', '07', '08', '09'].flatMap((day) => memoryPhotos(`2019-08-${day}`, 3)), 0],
    ['four fifths on one day', [...memoryPhotos('2019-08-09', 12), ...memoryPhotos('2019-10-01', 3)], 1],
    ['less than four fifths on one day', [...memoryPhotos('2019-08-09', 11), ...memoryPhotos('2019-10-01', 3)], 0],
  ])('should judge an album of %s', async (_, photos, count) => {
    const days = ['04', '05', '09'].map((day) => cards(`2025-08-${day}`, [memoryAlbum('Lantern Fair', photos)]));

    const found = await Promise.all(days);
    expect(found.flat()).toHaveLength(count);
  });

  it('should leave the strays of an album off its card', async () => {
    const burst = memoryPhotos('2019-08-09', 12);
    const [card] = await cards('2025-08-09', [
      memoryAlbum('Lantern Fair', [...burst, ...memoryPhotos('2019-10-01', 2)]),
    ]);

    expect(ids(card.photos)).toEqual(ids(burst));
  });

  it('should count photos after midnight as part of the evening', async () => {
    const photos = memoryPhotos('2019-08-09', 7, {}, { minutes: 140 });
    expect(photos.at(-1)!.day).toBe('2019-08-09');
    const late = ['00:20', '01:10', '02:30'].map((time) => memoryPhoto(`2019-08-10T${time}`));

    const albums = [memoryAlbum('Lantern Fair', [...photos, ...late])];
    expect(await cards('2025-08-09', albums)).toHaveLength(1);
    expect(await cards('2025-08-10', albums)).toEqual([]);
  });

  it('should not name a card after an album that only says where or when', async () => {
    const photos = memoryPhotos('2019-08-09', 12, places.porto);

    expect(await cards('2025-08-09', [memoryAlbum('Weekend in Porto 2019', photos)])).toEqual([]);
    expect(await cards('2025-08-09', [memoryAlbum('Untitled', photos)])).toEqual([]);
  });

  describe('over several years', () => {
    const editions = [
      memoryAlbum('91st Lantern Fair 2019', memoryPhotos('2019-08-09', 12)),
      memoryAlbum('The Lantern Fair 2022', memoryPhotos('2022-08-12', 12)),
      memoryAlbum('Lantern fair (2023)', memoryPhotos('2023-08-11', 12)),
    ];

    it('should make one card, on the anniversary of the latest', async () => {
      expect(await cards('2025-08-11', editions)).toEqual([
        expect.objectContaining({
          key: 'event:lantern fair',
          title: 'Lantern fair',
          subtitle: '2019, 2022 and 2023',
          photos: expect.toSatisfy((photos: MemoryPhoto[]) => photos.length === 36),
          covers: ['2019-08-09', '2022-08-12', '2023-08-11'].map((day) => ({ from: day, to: day })),
        }),
      ]);
      expect(await cards('2025-08-09', editions)).toEqual([]);
      expect(await cards('2025-08-12', editions)).toEqual([]);
    });

    describe('with a short visit', () => {
      it('should count it when another year shows the event is one', async () => {
        const [card] = await cards('2025-08-10', [...editions, shortVisit('Lantern Fair 2024')]);

        expect(card).toMatchObject({ key: 'event:lantern fair', subtitle: '2019 to 2024' });
        expect(card.photos).toHaveLength(41);
      });

      it('should not count it with too few photos, or under another name', async () => {
        expect(await cards('2025-08-10', [...editions, shortVisit('Lantern Fair 2024', 4)])).toEqual([]);
        expect(await cards('2025-08-10', [...editions, shortVisit('Passport scans')])).toEqual([]);
      });

      it('should not let two of them vouch for each other', async () => {
        const earlier = memoryAlbum('Passport scans 2014', memoryPhotos('2014-08-10', 6, {}, { minutes: 4 }));

        expect(await cards('2025-08-10', [earlier, shortVisit('Passport scans 2024')])).toEqual([]);
      });
    });

    it('should leave out an edition from the year of the card', async () => {
      expect(await cards('2023-08-12', editions)).toEqual([
        expect.objectContaining({ subtitle: '2019 and 2022', title: 'The Lantern Fair' }),
      ]);
    });
  });

  it('should take two albums of one event as one, and the larger of two names', async () => {
    const [phone, camera] = [memoryPhotos('2019-08-09', 12), memoryPhotos('2019-08-09', 13, {}, { minutes: 31 })];
    const albums = [
      memoryAlbum('Lantern Fair', phone),
      memoryAlbum('Lantern Fair 2019', camera),
      memoryAlbum('Out with Alice', phone.slice(0, 10)),
    ];

    const found = await cards('2025-08-09', albums);

    expect(found.map(({ title }) => title)).toEqual(['Lantern Fair']);
    expect(found[0].photos).toHaveLength(25);
  });

  it('should not speak for a day it was a small part of', async () => {
    const dinner = memoryPhotos('2019-08-09', 10, {}, { minutes: 6 });
    const hike = Array.from({ length: 20 }, (_, index) =>
      memoryPhoto(`2019-08-09T${12 + Math.floor(index / 4)}:${10 + (index % 4) * 10}`),
    );

    const [card] = await cards('2025-08-09', [memoryAlbum('Dinner with Alice', dinner)], hike);

    expect(card.covers).toEqual([]);
  });

  it('should leave Christmas to its own card once that has enough years', async () => {
    const christmases = ['2020', '2021', '2022'].map((year) => memoryPhotos(`${year}-12-24`, 12));
    const album = memoryAlbum('Christmas 2022', christmases[2]);

    expect(await cards('2025-12-24', [album])).toHaveLength(1);
    expect(await cards('2025-12-24', [album], christmases.flat())).toEqual([]);
    const lunch = memoryAlbum('Christmas at the lighthouse', christmases[2]);
    expect(await cards('2025-12-24', [lunch], christmases.flat())).toHaveLength(1);
  });

  it('should treat an album named Halloween like any other', async () => {
    const halloweens = ['2020', '2021', '2022'].map((year) => memoryPhotos(`${year}-10-31`, 20));

    expect(await cards('2025-10-31', [memoryAlbum('Halloween 2022', halloweens[2])], halloweens.flat())).toEqual([
      expect.objectContaining({ title: 'Halloween', subtitle: '31 October 2022' }),
    ]);
  });

  it('should work the same on a day at home', async () => {
    const photos = memoryPhotos('2019-08-09', 12, places.oslo);

    expect(
      await cards(
        '2025-08-09',
        [memoryAlbum('Lantern Fair', photos)],
        livingAt(places.oslo, '2018-01-01', '2020-12-31'),
      ),
    ).toHaveLength(1);
  });
});
