import { locationOf } from 'src/memories/familiar-places.js';
import type { MemoryPhoto } from 'src/memories/memory-kind.js';

/**
A stay with the camera photos taken during it that have no location: those for which the nearest photos with one, before
and after, are both of the stay. `photos` is the whole library, oldest first.
*/
export const withUnlocated = (stay: MemoryPhoto[], photos: MemoryPhoto[]) => {
  const there = new Set(stay);
  const all: MemoryPhoto[] = [];
  let unlocated: MemoryPhoto[] = [];
  let wasThere = false;
  for (const photo of photos) {
    if (!locationOf(photo)) {
      if (wasThere && photo.isCamera) {
        unlocated.push(photo);
      }
      continue;
    }
    if (there.has(photo)) {
      all.push(...unlocated, photo);
    }
    wasThere = there.has(photo);
    unlocated = [];
  }
  return all;
};
