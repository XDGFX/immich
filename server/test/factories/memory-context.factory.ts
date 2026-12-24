import { DateTime } from 'luxon';
import { findFamiliarPlaces } from 'src/memories/familiar-places.js';
import type { MemoryAlbum, MemoryContext, MemoryPhoto } from 'src/memories/memory-kind.js';
import { newPhotoPicker } from 'src/memories/photo-picker.js';

export const memoryDay = (day: string) => DateTime.fromISO(day, { zone: 'utc' }) as DateTime<true>;

/** a context over the given photos, with no embeddings; a kind that needs a repository passes its own */
export const memoryContext = (
  day: string,
  photos: MemoryPhoto[],
  { albums = [], ...overrides }: Partial<MemoryContext> & { albums?: MemoryAlbum[] } = {},
): MemoryContext => {
  const ordered = [...photos].sort((a, b) => a.takenAt.getTime() - b.takenAt.getTime());
  return {
    ownerId: 'owner',
    target: memoryDay(day),
    library: { photos: ordered, albums, familiarPlaces: findFamiliarPlaces(ordered) },
    picker: newPhotoPicker(() => Promise.resolve(new Map())),
    repositories: {} as MemoryContext['repositories'],
    ...overrides,
  };
};
