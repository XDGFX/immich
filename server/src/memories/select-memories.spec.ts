import type { MemoryHistory } from 'src/memories/history.js';
import { MemoryLane, type MemoryCandidate, type MemoryKind } from 'src/memories/memory-kind.js';
import { selectMemories, type ActiveMemory } from 'src/memories/select-memories.js';
import { memoryContext } from 'test/factories/memory-context.factory.js';
import { memoryPhotos, places } from 'test/factories/memory-photo.factory.js';

const candidate = (key: string, overrides: Partial<MemoryCandidate> = {}): MemoryCandidate => ({
  key,
  title: key,
  photos: memoryPhotos('2019-03-04', 4),
  showDays: 3,
  memoryAt: new Date('2019-03-04T00:00:00.000Z'),
  rank: { significance: 0.5, relevance: 0.5, surprise: 0.5 },
  ...overrides,
});

const kind = (name: string, candidates: MemoryCandidate[], overrides: Partial<MemoryKind> = {}): MemoryKind => ({
  name,
  lane: MemoryLane.EventOrTrip,
  repeatAfterDays: 180,
  generate: () => candidates,
  passes: () => true,
  ...overrides,
});

const select = (
  kinds: MemoryKind[],
  {
    day = '2025-03-04',
    history = {},
    active = [],
  }: { day?: string; history?: MemoryHistory; active?: ActiveMemory[] } = {},
) => selectMemories({ context: memoryContext(day, []), kinds, history, active, onError: vi.fn() });

const keys = (cards: Awaited<ReturnType<typeof select>>) => cards.map(({ candidate }) => candidate.key);

const naming = (from: string, to: string) =>
  kind('event', [candidate('event', { covers: [{ from, to }] })], { renames: ['day'] });

describe('selectMemories', () => {
  it('should leave out a card that fails its bar', async () => {
    const picky = kind('picky', [candidate('dull'), candidate('good')], { passes: ({ key }) => key === 'good' });

    expect(keys(await select([picky]))).toEqual(['good']);
  });

  it('should not repeat a card until the gap has passed', async () => {
    const history = { card: { kind: 'any', shownOn: '2025-01-01' } };
    const kinds = [kind('any', [candidate('card')])];

    expect(await select(kinds, { day: '2025-06-29', history })).toHaveLength(0);
    expect(await select(kinds, { day: '2025-06-30', history })).toHaveLength(1);
  });

  describe('cards about a return to a place', () => {
    const { bergen, voss, porto } = places;
    const history = { shown: { kind: 'back', shownOn: '2025-03-02', place: bergen } };

    it('should count a card near one shown before as a repeat, whatever its key', async () => {
      const kinds = [kind('back', [candidate('near', { place: voss }), candidate('far', { place: porto })])];

      expect(keys(await select(kinds, { history }))).toEqual(['far']);
      expect(await select(kinds, { history, day: '2025-12-01' })).toHaveLength(2);
    });

    it('should show only the better of two that are near each other', async () => {
      const better = { significance: 1, relevance: 1, surprise: 1 };
      const kinds = [
        kind('back', [candidate('bergen', { place: bergen }), candidate('voss', { place: voss, rank: better })]),
      ];

      expect(keys(await select(kinds))).toEqual(['voss']);
    });

    it('should not be held back by another kind', async () => {
      expect(await select([kind('other', [candidate('near', { place: voss })])], { history })).toHaveLength(1);
    });
  });

  it('should put lanes in order, whatever order the kinds are registered in', async () => {
    const kinds = [MemoryLane.RandomPick, MemoryLane.Recap, MemoryLane.OnThisDay, MemoryLane.EventOrTrip].map((lane) =>
      kind(MemoryLane[lane], [candidate(MemoryLane[lane])], { lane }),
    );

    const cards = await select(kinds);

    expect(keys(cards)).toEqual(['Recap', 'EventOrTrip', 'OnThisDay', 'RandomPick']);
    expect(cards.map(({ rank }) => Math.floor(rank))).toEqual([0, 2, 4, 5]);
  });

  it('should put the better card first within a lane', async () => {
    const plain = candidate('plain', { rank: { significance: 0.1, relevance: 0.1, surprise: 0.1 } });
    const special = candidate('special', { rank: { significance: 1, relevance: 1, surprise: 1 } });

    expect(keys(await select([kind('any', [plain, special])]))).toEqual(['special', 'plain']);
  });

  it('should drop the lower of two cards with the same photos', async () => {
    const photos = memoryPhotos('2019-03-04', 4);
    const day = kind('day', [candidate('day', { photos })], { lane: MemoryLane.OnThisDay });
    const event = kind('event', [candidate('event', { photos })]);

    expect(keys(await select([day, event]))).toEqual(['event']);
  });

  it('should drop a card whose photos are already on show', async () => {
    const photos = memoryPhotos('2019-03-04', 4);
    const active = [{ assetIds: photos.map(({ id }) => id) }];

    expect(await select([kind('any', [candidate('card', { photos })])], { active })).toHaveLength(0);
  });

  it('should not lose a recap to a small card already on show', async () => {
    const photos = memoryPhotos('2019-03-04', 4);
    const active = [{ assetIds: photos.slice(0, 2).map(({ id }) => id) }];
    const recap = kind('recap', [candidate('recap', { photos })], { lane: MemoryLane.Recap });

    expect(keys(await select([recap], { active }))).toEqual(['recap']);
  });

  it('should keep cards that share only a photo or two', async () => {
    const photos = memoryPhotos('2019-03-04', 8);
    const active = [
      { assetIds: photos.slice(0, 2).map(({ id }) => id) },
      { assetIds: photos.slice(2, 3).map(({ id }) => id) },
    ];
    const other = { assetIds: [...photos.slice(0, 2), ...memoryPhotos('2020-03-04', 8)].map(({ id }) => id) };

    expect(await select([kind('any', [candidate('card', { photos })])], { active: [other] })).toHaveLength(1);
    expect(await select([kind('any', [candidate('card', { photos })])], { active })).toHaveLength(0);
  });

  describe('covered days', () => {
    const quiet = kind('quiet', [candidate('day', { photos: memoryPhotos('2019-03-06', 4) })], {
      lane: MemoryLane.OnThisDay,
      yieldsToCover: true,
    });
    const covers = [{ from: '2019-03-04', to: '2019-03-13' }];

    it('should drop a card about a day that a better card covers', async () => {
      const longer = kind('longer', [candidate('longer', { covers })]);

      expect(keys(await select([quiet, longer]))).toEqual(['longer']);
    });

    it('should stay quiet for the rest of those days after the better card has gone', async () => {
      const history = { longer: { kind: 'longer', shownOn: '2025-03-04', covers } };

      expect(await select([quiet], { day: '2025-03-10', history })).toHaveLength(0);
      expect(await select([quiet], { day: '2026-03-06', history })).toHaveLength(1);
    });

    it('should leave other kinds alone', async () => {
      const history = { longer: { kind: 'longer', shownOn: '2025-03-04', covers } };
      const loud = { ...quiet, yieldsToCover: false };

      expect(await select([loud], { day: '2025-03-06', history })).toHaveLength(1);
    });
  });

  it('should carry on with the other kinds when one fails', async () => {
    const broken = kind('broken', [], {
      generate: () => {
        throw new Error('broken');
      },
    });

    expect(keys(await select([broken, kind('fine', [candidate('card')])]))).toEqual(['card']);
  });

  it('should leave out a card with nothing for a cover', async () => {
    const photos = memoryPhotos('2019-03-04', 4, { isVideo: true });

    expect(await select([kind('any', [candidate('card', { photos })])])).toHaveLength(0);
  });

  describe('when an album names days already shown', () => {
    const shown = { kind: 'day', shownOn: '2025-03-04', covers: [{ from: '2019-03-04', to: '2019-03-04' }] };

    it('should not make a second card, whichever started first', async () => {
      const history = { day: shown };

      expect(await select([naming('2019-03-03', '2019-03-05')], { day: '2025-03-03', history })).toHaveLength(0);
      expect(await select([naming('2019-03-04', '2019-03-04')], { day: '2025-03-05', history })).toHaveLength(0);
    });

    it('should make one for other days, other kinds and the next year', async () => {
      const event = naming('2019-03-04', '2019-03-04');

      expect(await select([naming('2019-03-05', '2019-03-06')], { history: { day: shown } })).toHaveLength(1);
      expect(await select([event], { history: { day: { ...shown, kind: 'annual' } } })).toHaveLength(1);
      expect(await select([event], { day: '2026-03-04', history: { day: shown } })).toHaveLength(1);
    });

    it('should make one for a small part of a longer card', async () => {
      const history = { day: { ...shown, covers: [{ from: '2019-03-01', to: '2019-03-07' }] } };

      expect(await select([naming('2019-03-03', '2019-03-05')], { history })).toHaveLength(1);
    });
  });
});
