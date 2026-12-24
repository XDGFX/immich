import { DateTime } from 'luxon';
import { findFamiliarPlaces } from 'src/memories/familiar-places.js';
import type { MemoryHistory } from 'src/memories/history.js';
import type { MemoryAlbum, MemoryCandidate, MemoryContext, MemoryKind, MemoryPhoto } from 'src/memories/memory-kind.js';
import { newPhotoPicker } from 'src/memories/photo-picker.js';
import { selectMemories } from 'src/memories/select-memories.js';

export const memoryDay = (day: string) => DateTime.fromISO(day, { zone: 'utc' }) as DateTime<true>;

/** `count` days in a row */
export const daysFrom = (from: string, count: number) =>
  Array.from({ length: count }, (_, index) => memoryDay(from).plus({ days: index }).toISODate());

/** a context over the given photos, with no embeddings; a kind that needs a repository passes its own */
export const memoryContext = (
  day: string,
  photos: MemoryPhoto[],
  {
    albums = [],
    accountHolderId,
    ...overrides
  }: Partial<MemoryContext> & { albums?: MemoryAlbum[]; accountHolderId?: string } = {},
): MemoryContext => {
  const ordered = [...photos].sort((a, b) => a.takenAt.getTime() - b.takenAt.getTime());
  return {
    ownerId: 'owner',
    target: memoryDay(day),
    library: { photos: ordered, albums, accountHolderId, familiarPlaces: findFamiliarPlaces(ordered) },
    picker: newPhotoPicker(() => Promise.resolve(new Map())),
    repositories: {} as MemoryContext['repositories'],
    ...overrides,
  };
};

/** the cards of one kind that meet its bar */
export const memoryCards = async (kind: MemoryKind, context: MemoryContext) => {
  const cards: MemoryCandidate[] = [];
  for (const candidate of await kind.generate(context)) {
    if (!kind.passes || (await kind.passes(candidate, context))) {
      cards.push(candidate);
    }
  }
  return cards;
};

/** the cards of one kind that would start showing, with their photos picked */
export const selectedMemories = async (kind: MemoryKind, context: MemoryContext, history: MemoryHistory = {}) => {
  const { selected } = await selectMemories({
    context,
    kinds: [kind],
    history,
    active: [],
    onError: (_, error) => {
      throw error;
    },
  });
  return selected;
};
