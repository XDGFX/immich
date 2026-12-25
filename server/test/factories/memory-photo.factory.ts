import { DateTime } from 'luxon';
import type { MemoryAlbum, MemoryPhoto } from 'src/memories/memory-kind.js';
import { newUuid } from 'test/small.factory.js';

export const places = {
  oslo: { latitude: 59.91, longitude: 10.75, city: 'Oslo', state: 'Oslo', country: 'Norway' },
  bergen: { latitude: 60.39, longitude: 5.32, city: 'Bergen', state: 'Vestland', country: 'Norway' },
  voss: { latitude: 60.63, longitude: 6.42, city: 'Voss', state: 'Vestland', country: 'Norway' },
  porto: { latitude: 41.15, longitude: -8.61, city: 'Porto', state: 'Porto', country: 'Portugal' },
  lisbon: { latitude: 38.72, longitude: -9.14, city: 'Lisbon', state: 'Lisbon', country: 'Portugal' },
  madrid: { latitude: 40.42, longitude: -3.7, city: 'Madrid', state: 'Madrid', country: 'Spain' },
};

export const memoryPhoto = (takenAt: string, overrides: Partial<MemoryPhoto> = {}): MemoryPhoto => {
  const date = DateTime.fromISO(takenAt, { zone: 'utc' });
  const id = overrides.id ?? newUuid();
  return {
    id,
    assetIds: [id],
    takenAt: date.toJSDate(),
    day: date.toISODate()!,
    isVideo: false,
    isCamera: true,
    isFavorite: false,
    isEdited: false,
    rating: null,
    latitude: null,
    longitude: null,
    city: null,
    state: null,
    country: null,
    duplicateId: null,
    people: [],
    mayShowHidden: false,
    isWithHidden: false,
    look: null,
    exposureSeconds: null,
    ...overrides,
  };
};

/** `count` photos on one day, `minutes` apart, starting at 09:00 */
export const memoryPhotos = (
  day: string,
  count: number,
  overrides: Partial<MemoryPhoto> = {},
  { minutes = 30 }: { minutes?: number } = {},
) =>
  Array.from({ length: count }, (_, index) =>
    memoryPhoto(
      DateTime.fromISO(`${day}T09:00:00`, { zone: 'utc' })
        .plus({ minutes: index * minutes })
        .toISO()!,
      overrides,
    ),
  );

/** one photo each week, enough to make a place home for the period */
export const livingAt = (place: Partial<MemoryPhoto>, from: string, to: string) => {
  const photos: MemoryPhoto[] = [];
  const end = DateTime.fromISO(to, { zone: 'utc' });
  for (let date = DateTime.fromISO(from, { zone: 'utc' }); date <= end; date = date.plus({ weeks: 1 })) {
    photos.push(memoryPhoto(date.set({ hour: 12 }).toISO()!, place));
  }
  return photos;
};

export const memoryAlbum = (name: string, photos: MemoryPhoto[]): MemoryAlbum => ({ id: newUuid(), name, photos });
