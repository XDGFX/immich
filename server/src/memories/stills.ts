import type { MemoryPhoto } from 'src/memories/memory-kind.js';

export const stillsOf = (photos: MemoryPhoto[]) => photos.filter(({ isVideo }) => !isVideo);
