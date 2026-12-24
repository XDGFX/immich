import type { MemoryPhoto } from 'src/memories/memory-kind.js';

export const quality = (photo: MemoryPhoto, prefer?: (photo: MemoryPhoto) => number) =>
  (photo.isFavorite ? 3 : 0) +
  Math.max(0, (photo.rating ?? 0) - 3) +
  (photo.people.length > 0 ? 0.5 : 0) -
  (photo.isVideo ? 0.25 : 0) +
  (prefer?.(photo) ?? 0);

/** The photo with the highest score, the first of them on a tie. */
export const bestOf = (photos: MemoryPhoto[], scoreOf: (photo: MemoryPhoto) => number) => {
  let winner: { photo: MemoryPhoto; score: number } | undefined;
  for (const photo of photos) {
    const score = scoreOf(photo);
    if (!winner || score > winner.score) {
      winner = { photo, score };
    }
  }
  return winner?.photo;
};
