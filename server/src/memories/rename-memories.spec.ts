import type { MemoryHistoryEntry } from 'src/memories/history.js';
import { MemoryLane, type MemoryKind } from 'src/memories/memory-kind.js';
import { findRenames } from 'src/memories/rename-memories.js';
import { memoryContext } from 'test/factories/memory-context.factory.js';

const covers = [{ from: '2019-03-04', to: '2019-03-04' }];
const event: MemoryKind = {
  name: 'event',
  lane: MemoryLane.EventOrTrip,
  repeatAfterDays: 300,
  renames: ['day'],
  passes: () => true,
  generate: () => [
    {
      key: 'event:lantern fair',
      title: 'Lantern Fair',
      photos: [],
      covers,
      showDays: 3,
      memoryAt: new Date('2019-03-04T00:00:00.000Z'),
      rank: { significance: 1, relevance: 1, surprise: 1 },
    },
  ],
};
const renames = (entry: Partial<MemoryHistoryEntry> = {}, kind = event) =>
  findRenames({
    context: memoryContext('2025-03-04', []),
    kinds: [kind],
    history: { shown: { kind: 'day', shownOn: '2025-03-04', covers, memoryId: 'memory', ...entry } },
    onError: vi.fn(),
  });

describe(findRenames.name, () => {
  it('should give a card already made the name of its days', async () => {
    expect(await renames()).toEqual([{ memoryId: 'memory', title: 'Lantern Fair' }]);
  });

  it.each([
    ['of another kind', { kind: 'annual' }],
    ['about other days', { covers: [{ from: '2019-03-05', to: '2019-03-05' }] }],
    ['from last year', { shownOn: '2024-03-04' }],
    ['with no memory', { memoryId: undefined }],
  ])('should leave a card %s', async (_, entry) => {
    expect(await renames(entry)).toEqual([]);
  });

  it('should ignore kinds that rename nothing', async () => {
    expect(await renames({}, { ...event, renames: undefined })).toEqual([]);
  });
});
