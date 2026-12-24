import { trip } from 'src/memories/kinds/trip.js';
import type { MemoryAlbum, MemoryPhoto } from 'src/memories/memory-kind.js';
import { daysFrom, memoryCards, memoryContext, selectedMemories } from 'test/factories/memory-context.factory.js';
import { livingAt, memoryAlbum, memoryPhoto, memoryPhotos, places } from 'test/factories/memory-photo.factory.js';

const home = livingAt(places.oslo, '2018-01-01', '2020-12-31');
const homeExcept = (from: string, to: string) => home.filter(({ day }) => day < from || day > to);

const away = (from: string, days: number, perDay: number, place: Partial<MemoryPhoto>) =>
  daysFrom(from, days).flatMap((day) => memoryPhotos(day, perDay, place));

/** 15 photos over two days, all but the given number of them in one burst */
const tripShowing = (count: number) => [
  ...memoryPhotos('2019-06-03', 16 - count, places.porto, { minutes: 0.05 }),
  ...memoryPhotos('2019-06-04', count - 1, places.porto),
];

const cards = (day: string, photos: MemoryPhoto[], albums: MemoryAlbum[] = []) =>
  memoryCards(trip, memoryContext(day, photos, { albums }));

describe('trips', () => {
  it('should show a trip for about three days from the anniversary of its first day', async () => {
    const photos = [...homeExcept('2019-06-03', '2019-06-08'), ...away('2019-06-03', 6, 4, places.porto)];

    expect(await cards('2025-06-03', photos)).toEqual([
      expect.objectContaining({
        key: 'trip:2019-06-03',
        showDays: 3,
        title: 'Six days in Porto',
        subtitle: 'June 2019',
        covers: [{ from: '2019-06-03', to: '2019-06-08' }],
      }),
    ]);
    expect(await cards('2025-06-02', photos)).toEqual([]);
    expect(await cards('2025-06-04', photos)).toEqual([]);
    expect(await cards('2019-06-03', photos)).toEqual([]);
  });

  it.each([
    ['one day', away('2019-06-03', 1, 20, places.porto)],
    ['fewer than 15 photos', away('2019-06-03', 2, 7, places.porto)],
    ['15 photos, of which a card would show seven', tripShowing(7)],
    ['a place near home', away('2019-06-03', 3, 8, { ...places.oslo, latitude: 60.4 })],
  ])('should not make a trip of %s', async (_, photos) => {
    expect(await cards('2025-06-03', [...homeExcept('2019-06-03', '2019-06-08'), ...photos])).toEqual([]);
  });

  it('should accept exactly two days and 15 photos, of which a card would show eight', async () => {
    const photos = [...homeExcept('2019-06-03', '2019-06-08'), ...tripShowing(8)];

    const [card] = await selectedMemories(trip, memoryContext('2025-06-03', photos));

    expect(card.candidate.photos).toHaveLength(15);
    expect(card.picked.photos).toHaveLength(8);
  });

  it('should end one trip when photos show a return home', async () => {
    const photos = [
      ...homeExcept('2019-06-01', '2019-06-12'),
      ...away('2019-06-03', 2, 8, places.porto),
      ...memoryPhotos('2019-06-05', 1, places.oslo),
      ...away('2019-06-06', 2, 8, places.madrid),
    ];

    const [first] = await cards('2025-06-03', photos);
    const [second] = await cards('2025-06-06', photos);

    expect([first.title, second.title]).toEqual(['Two days in Porto', 'Two days in Madrid']);
  });

  it('should add camera photos without a location by date, but not pictures from elsewhere', async () => {
    const camera = memoryPhotos('2019-06-04', 3);
    const saved = memoryPhotos('2019-06-04', 1, { isCamera: false });
    const leaving = memoryPhoto('2019-06-03T07:00');
    const photos = [
      ...homeExcept('2019-06-03', '2019-06-05'),
      memoryPhoto('2019-06-03T08:00', places.oslo),
      ...away('2019-06-03', 3, 6, places.porto),
      ...camera,
      ...saved,
      leaving,
    ];

    const [card] = await cards('2025-06-03', photos);
    const ids = card.photos.map(({ id }) => id);

    expect(ids).toEqual(expect.arrayContaining(camera.map(({ id }) => id)));
    expect(ids).not.toContain(saved[0].id);
    expect(ids).not.toContain(leaving.id);
  });

  it('should split a trip of over two weeks by place', async () => {
    const photos = [
      ...homeExcept('2019-06-01', '2019-06-30'),
      ...away('2019-06-03', 9, 3, places.porto),
      ...away('2019-06-12', 9, 3, places.madrid),
    ];

    const [first] = await cards('2025-06-03', photos);
    const [second] = await cards('2025-06-12', photos);

    expect([first.title, second.title]).toEqual(['Nine days in Porto', 'Nine days in Madrid']);
  });

  it('should keep two weeks in several places as one card', async () => {
    const photos = [
      ...homeExcept('2019-06-01', '2019-06-30'),
      ...away('2019-06-03', 7, 3, places.porto),
      ...away('2019-06-10', 7, 3, places.madrid),
    ];

    expect(await cards('2025-06-03', photos)).toEqual([
      expect.objectContaining({ title: 'Fourteen days in Portugal and Spain' }),
    ]);
  });

  it('should fold a brief stop into the stay around it when splitting', async () => {
    const photos = [
      ...homeExcept('2019-06-01', '2019-06-30'),
      ...away('2019-06-03', 8, 3, places.porto),
      ...away('2019-06-11', 1, 3, places.madrid),
      ...away('2019-06-12', 8, 3, places.lisbon),
    ];

    expect(await cards('2025-06-03', photos)).toEqual([expect.objectContaining({ title: 'Nine days in Porto' })]);
    expect(await cards('2025-06-12', photos)).toEqual([expect.objectContaining({ title: 'Eight days in Lisbon' })]);
  });

  it('should call a Saturday and Sunday a weekend', async () => {
    const photos = [...homeExcept('2019-06-07', '2019-06-10'), ...away('2019-06-08', 2, 8, places.bergen)];

    expect(await cards('2025-06-08', photos)).toEqual([expect.objectContaining({ title: 'A weekend in Bergen' })]);
  });

  it('should leave a trip that was mostly one named event to the event', async () => {
    const stay = away('2019-06-03', 5, 4, places.porto);
    const photos = [...homeExcept('2019-06-03', '2019-06-07'), ...stay];
    const until = (last: string) => stay.filter(({ day }) => day > '2019-06-03' && day <= last);

    expect(await cards('2025-06-03', photos, [memoryAlbum('Lantern Fair', until('2019-06-07'))])).toEqual([]);
    const [card] = await cards('2025-06-03', photos, [memoryAlbum('Lantern Fair', until('2019-06-05'))]);
    expect(card.photos).toHaveLength(20);
    expect(await cards('2025-06-03', photos, [memoryAlbum('Trip to Porto', stay)])).toHaveLength(1);
  });
});
