import { historyEntry, type MemoryHistory } from 'src/memories/history.js';
import {
  MemoryLane,
  type MemoryCandidate,
  type MemoryKind,
  type MemoryKindName,
  type MemoryPhoto,
} from 'src/memories/memory-kind.js';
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

/** `name` may be made up, as the selection knows none of the real ones */
const kind = (name: string, candidates: MemoryCandidate[], overrides: Partial<MemoryKind> = {}): MemoryKind => ({
  name: name as MemoryKindName,
  lane: MemoryLane.EventOrTrip,
  repeatAfterDays: 180,
  generate: () => candidates,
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

/** a card made earlier, better than any candidate unless given a rank */
const onShow = (photos: MemoryPhoto[], overrides: Partial<ActiveMemory> = {}): ActiveMemory => ({
  id: 'active',
  assetIds: photos.map(({ id }) => id),
  isSaved: false,
  rank: 0,
  from: '2025-03-04',
  to: '2025-03-04',
  ...overrides,
});

const keys = (cards: Awaited<ReturnType<typeof select>>) => cards.map(({ candidate }) => candidate.key);

const naming = (from: string, to: string) =>
  kind('event', [candidate('event', { covers: [{ from, to }] })], { renames: ['day_in'] });

const trip = (from: string, to: string) => kind('trip', [candidate(`trip:${from}`, { covers: [{ from, to }] })]);

const random = (keys: string[], overrides: Partial<MemoryKind> = {}) =>
  kind(
    'random',
    keys.map((key, index) => candidate(key, { photos: memoryPhotos(`20${10 + index}-03-04`, 4) })),
    { lane: MemoryLane.RandomPick, ...overrides },
  );

/** runs the days in the order given, remembering each card as the job does */
const run = async (days: string[], kinds: MemoryKind[], history: MemoryHistory = {}) => {
  const shown: Record<string, string[]> = {};
  for (const day of days) {
    const cards = await select(kinds, { day, history });
    shown[day] = keys(cards);
    for (const card of cards) {
      history[card.candidate.key] = historyEntry(card.kind, card.candidate, day, card.picked.assetIds);
    }
  }
  return shown;
};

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

  describe('a card whose days have changed since it was shown', () => {
    const history = {
      'trip:2019-03-04': {
        kind: 'trip',
        shownOn: '2025-03-04',
        covers: [{ from: '2019-03-04', to: '2019-03-06' }],
      },
    };

    it('should count as a repeat, whatever its first day is now', async () => {
      expect(await select([trip('2019-03-02', '2019-03-06')], { day: '2025-03-02', history })).toHaveLength(0);
      expect(await select([trip('2019-03-05', '2019-03-06')], { day: '2025-03-05', history })).toHaveLength(0);
    });

    it('should not be confused with another that shares a day, another kind or another year', async () => {
      expect(await select([trip('2019-03-06', '2019-03-09')], { day: '2025-03-06', history })).toHaveLength(1);
      const other: MemoryKind = { ...trip('2019-03-03', '2019-03-06'), name: 'back_here' };
      expect(await select([other], { day: '2025-03-03', history })).toHaveLength(1);
      expect(await select([trip('2019-03-03', '2019-03-06')], { day: '2026-03-03', history })).toHaveLength(1);
    });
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

    expect(await select([kind('any', [candidate('card', { photos })])], { active: [onShow(photos)] })).toHaveLength(0);
  });

  it('should not lose a card to a smaller one with some of its photos', async () => {
    const photos = memoryPhotos('2019-03-04', 8);
    const birthday = onShow(photos.slice(0, 1), { rank: undefined });
    const small = kind('small', [candidate('small', { photos: photos.slice(1, 3) })], { lane: MemoryLane.Birthday });
    const trip = kind('trip', [candidate('trip', { photos })]);

    expect(keys(await select([small, trip], { active: [birthday] }))).toEqual(['small', 'trip']);
  });

  describe('a better card about photos already on show', () => {
    const photos = memoryPhotos('2019-03-04', 8);
    const day = (overrides: Partial<ActiveMemory> = {}) => onShow(photos.slice(0, 5), { rank: 4.5, ...overrides });
    const trip = kind('trip', [candidate('trip', { photos })]);
    const replaced = async (active: ActiveMemory[], kinds = [trip]) => {
      const cards = await select(kinds, { active });
      return cards.map(({ candidate, replaces }) => [candidate.key, replaces]);
    };

    it('should take the place of the other', async () => {
      expect(await replaced([day()])).toEqual([['trip', ['active']]]);
    });

    it('should also replace one that starts while it is on show, but not one that starts later', async () => {
      expect(await replaced([day({ from: '2025-03-06', to: '2025-03-06' })])).toEqual([['trip', ['active']]]);
      expect(await replaced([day({ from: '2025-03-07', to: '2025-03-07' })])).toEqual([['trip', []]]);
    });

    it('should not replace a saved one, a birthday or a better one', async () => {
      expect(await replaced([day({ isSaved: true })])).toEqual([]);
      expect(await replaced([day({ rank: undefined })])).toEqual([]);
      expect(await replaced([day({ rank: 2 })])).toEqual([]);
    });

    it('should replace nothing when it is a recap or a random pick', async () => {
      const recap = kind('recap', [candidate('recap', { photos })], { lane: MemoryLane.Recap });
      const pick = random([], { generate: () => [candidate('pick', { photos })] });

      expect(await replaced([day()], [recap])).toEqual([['recap', []]]);
      expect(await replaced([day({ rank: 5.99 })], [pick])).toEqual([]);
    });
  });

  it('should not lose a recap to a small card already on show', async () => {
    const photos = memoryPhotos('2019-03-04', 4);
    const active = [onShow(photos.slice(0, 2))];
    const recap = kind('recap', [candidate('recap', { photos })], { lane: MemoryLane.Recap });

    expect(keys(await select([recap], { active }))).toEqual(['recap']);
  });

  it('should keep cards that share less than half of their photos', async () => {
    const photos = memoryPhotos('2019-03-04', 8);
    const sharing = (count: number) => [onShow([...photos.slice(0, count), ...memoryPhotos('2020-03-04', 8)])];
    const kinds = [kind('any', [candidate('card', { photos })])];

    expect(await select(kinds, { active: sharing(3) })).toHaveLength(1);
    expect(await select(kinds, { active: sharing(4) })).toHaveLength(0);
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

  describe('random picks', () => {
    const letters = [...'abcdefgh'];

    it('should show at most two, without holding back other cards', async () => {
      const trips = kind('trips', [
        candidate('trip 1', { photos: memoryPhotos('2001-03-04', 4) }),
        candidate('trip 2', { photos: memoryPhotos('2002-03-04', 4) }),
        candidate('trip 3', { photos: memoryPhotos('2003-03-04', 4) }),
      ]);

      const cards = await select([random(letters), trips]);

      expect(cards.map(({ kind }) => kind.lane)).toEqual([
        MemoryLane.EventOrTrip,
        MemoryLane.EventOrTrip,
        MemoryLane.EventOrTrip,
        MemoryLane.RandomPick,
        MemoryLane.RandomPick,
      ]);
    });

    it('should share the two places between kinds', async () => {
      const kinds = [random(['a', 'b']), { ...random([]), generate: () => random(['c', 'd']).generate(undefined!) }];

      expect(await select(kinds)).toHaveLength(2);
    });

    it('should wait until the cards on show have gone', async () => {
      const shown = await run(['2025-03-04', '2025-03-05', '2025-03-06', '2025-03-07'], [random(letters)]);

      expect(Object.values(shown).map((cards) => cards.length)).toEqual([2, 0, 0, 2]);
    });

    it('should add nothing when the same days are run again', async () => {
      const history = {};
      const days = ['2025-03-04', '2025-03-05', '2025-03-06', '2025-03-07'];
      await run(days, [random(letters)], history);

      expect(Object.values(await run(days, [random(letters)], history)).flat()).toEqual([]);
    });

    it('should not start a card that would still be on show when two later ones are', async () => {
      const kinds = [random(letters)];
      const history = {};
      await run(['2025-03-06'], kinds, history);

      const shown = await run(['2025-03-04', '2025-03-03'], kinds, history);

      expect(Object.values(shown).map((cards) => cards.length)).toEqual([0, 2]);
    });

    it('should make the same choice each time, and another on another day', async () => {
      const choices = [];
      for (const day of ['2025-03-04', '2025-03-04', '2025-04-04', '2025-05-04', '2025-06-04']) {
        choices.push(
          keys(await select([random(letters)], { day }))
            .sort()
            .join(''),
        );
      }

      expect(choices[1]).toBe(choices[0]);
      expect(new Set(choices).size).toBeGreaterThan(2);
    });

    it('should try another when one fails its bar, repeats or shares photos', async () => {
      const photos = memoryPhotos('2005-03-04', 4);
      const kinds = [
        random(letters, { passes: ({ key }) => ['a', 'b', 'c', 'd'].includes(key) }),
        kind('trip', [candidate('trip', { photos })]),
      ];
      const history = { a: { kind: 'random', shownOn: '2025-01-01' } };
      const generate = kinds[0].generate;
      kinds[0].generate = async (context) => {
        const cards = await generate(context);
        return cards.map((card) => (card.key === 'b' ? { ...card, photos } : card));
      };

      const cards = await select(kinds, { history });

      expect(new Set(keys(cards))).toEqual(new Set(['c', 'd', 'trip']));
    });

    it('should do no work when there is no room', async () => {
      const history: MemoryHistory = {};
      await run(['2025-03-04'], [random(letters)], history);
      const generate = vi.fn(() => []);

      await select([random([], { generate })], { day: '2025-03-05', history });

      expect(generate).not.toHaveBeenCalled();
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
    const shown = { kind: 'day_in', shownOn: '2025-03-04', covers: [{ from: '2019-03-04', to: '2019-03-04' }] };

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
