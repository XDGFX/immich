import { dayIn } from 'src/memories/kinds/day-in.js';
import type { MemoryAlbum, MemoryPhoto } from 'src/memories/memory-kind.js';
import { memoryContext } from 'test/factories/memory-context.factory.js';
import { livingAt, memoryAlbum, memoryPhoto, memoryPhotos, places } from 'test/factories/memory-photo.factory.js';

const home = livingAt(places.oslo, '2018-01-01', '2020-12-31');
const nearHome = { ...places.oslo, latitude: 60.3, city: 'Eidsvoll' };
const burst = (count = 30, place: Partial<MemoryPhoto> = nearHome) =>
  memoryPhotos('2019-08-10', count, place, { minutes: 10 });
const cards = (day: string, photos: MemoryPhoto[], albums: MemoryAlbum[] = []) =>
  dayIn.generate(memoryContext(day, [...home, ...photos], { albums }));

describe('a day in a place', () => {
  it('should title a burst of photos somewhere rarely visited', async () => {
    expect(await cards('2025-08-10', burst())).toEqual([
      expect.objectContaining({
        key: 'day_in:2019-08-10',
        title: 'A day in Eidsvoll',
        subtitle: '10 August 2019',
        covers: [{ from: '2019-08-10', to: '2019-08-10' }],
      }),
    ]);
    expect(await cards('2025-08-11', burst())).toEqual([]);
  });

  it('should need 30 photos in one place', async () => {
    expect(await cards('2025-08-10', burst(29))).toEqual([]);
    const spread = memoryPhotos('2019-08-10', 30, nearHome).map((photo, index) => ({
      ...photo,
      latitude: 60.3 + index / 50,
    }));
    expect(await cards('2025-08-10', spread)).toEqual([]);
  });

  it('should pass over a place seen on more than three days', async () => {
    const visits = ['2019-05-01', '2019-06-01', '2020-07-01'].map((day) => memoryPhoto(`${day}T12:00`, nearHome));

    expect(await cards('2025-08-10', [...burst(), ...visits.slice(1)])).toHaveLength(1);
    expect(await cards('2025-08-10', [...burst(), ...visits])).toEqual([]);
  });

  it('should leave the days of a trip to the trip', async () => {
    const photos = [...burst(30, places.porto), ...memoryPhotos('2019-08-11', 5, places.porto)];

    expect(await cards('2025-08-10', photos)).toEqual([]);
    expect(await cards('2025-08-10', photos.slice(0, 30))).toHaveLength(1);
  });

  it('should add camera photos without a location taken during it', async () => {
    const camera = [memoryPhoto('2019-08-10T10:01'), memoryPhoto('2019-08-10T22:00')];

    const [card] = await cards('2025-08-10', [...burst(), ...camera]);

    expect(card.photos).toContain(camera[0]);
    expect(card.photos).not.toContain(camera[1]);
  });

  it('should leave a day that an album names to the event', async () => {
    const photos = burst();

    expect(await cards('2025-08-10', photos, [memoryAlbum('Lantern Fair', photos)])).toEqual([]);
  });
});
