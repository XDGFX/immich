import { groupBy, sortBy } from 'lodash-es';
import { addDays, daysBetween } from 'src/memories/days.js';
import { historyEntry, type MemoryHistory } from 'src/memories/history.js';
import {
  MIN_PHOTOS,
  MemoryLane,
  RANDOM_PICK_REPEAT_DAYS,
  type MemoryCandidate,
  type MemoryKind,
  type MemoryKindName,
  type MemoryPhoto,
} from 'src/memories/memory-kind.js';
import { newPhotoPicker } from 'src/memories/photo-picker.js';
import { selectMemories, type ActiveMemory } from 'src/memories/select-memories.js';
import { daysFrom, memoryContext } from 'test/factories/memory-context.factory.js';
import { memoryPhoto, memoryPhotos, places } from 'test/factories/memory-photo.factory.js';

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

const select = async (
  kinds: MemoryKind[],
  {
    day = '2025-03-04',
    history = {},
    active = [],
  }: { day?: string; history?: MemoryHistory; active?: ActiveMemory[] } = {},
) => {
  const { selected } = await selectMemories({
    context: memoryContext(day, []),
    kinds,
    history,
    active,
    onError: vi.fn(),
  });
  return selected;
};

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
    keys.map((key) => candidate(key, { photos: memoryPhotos('2010-03-04', 4) })),
    { lane: MemoryLane.RandomPick, repeatAfterDays: RANDOM_PICK_REPEAT_DAYS, ...overrides },
  );

const newServer = () => ({ history: {} as MemoryHistory, nextDrawOn: undefined as string | undefined });

/** Runs the job each night for the day and the three after it, remembering what the job does. */
const simulate = async (
  nights: string[],
  kindsOn: (night: string) => MemoryKind[],
  { server = newServer(), onError = vi.fn() }: { server?: ReturnType<typeof newServer>; onError?: () => void } = {},
) => {
  const shown: { key: string; from: string; to: string }[] = [];
  for (const night of nights) {
    for (const day of daysFrom(night, 4)) {
      const { selected, nextDrawOn } = await selectMemories({
        ...server,
        context: memoryContext(day, []),
        kinds: kindsOn(night),
        active: [],
        onError,
      });
      server.nextDrawOn = nextDrawOn;
      for (const { kind, candidate, picked } of selected) {
        server.history[candidate.key] = historyEntry(kind, candidate, day, picked.assetIds);
        shown.push({ key: candidate.key, from: day, to: addDays(day, candidate.showDays - 1) });
      }
    }
  }
  return sortBy(shown, ({ from }) => from);
};

const picksOf = async (photos: MemoryPhoto[], minPhotos?: number, loadEmbeddings = () => new Map()) => {
  const { selected } = await selectMemories({
    context: memoryContext('2025-03-04', [], {
      picker: newPhotoPicker(() => Promise.resolve(loadEmbeddings())),
    }),
    kinds: [kind('any', [candidate('card', { photos })], { minPhotos })],
    history: {},
    active: [],
    onError: vi.fn(),
  });
  return selected.map(({ picked }) => picked.photos.length);
};

type Shown = Awaited<ReturnType<typeof simulate>>;

/** days between each card and the next */
const gapsOf = (shown: Shown) => shown.slice(1).map(({ from }, index) => daysBetween(shown[index].from, from));

const mostOnShow = (shown: Shown) =>
  Math.max(0, ...shown.map(({ from: day }) => shown.filter(({ from, to }) => from <= day && day <= to).length));

/** days from the end of a card to the start of the same one */
const restsOf = (shown: Shown) =>
  Object.values(groupBy(shown, ({ key }) => key)).flatMap((cards) =>
    cards.slice(1).map(({ from }, index) => daysBetween(cards[index].to, from)),
  );

const manyKeys = (count: number) => Array.from({ length: count }, (_, index) => `card ${index}`);

describe('selectMemories', () => {
  it('should leave out a card that fails its bar', async () => {
    const picky = kind('picky', [candidate('dull'), candidate('good')], { passes: ({ key }) => key === 'good' });

    expect(keys(await select([picky]))).toEqual(['good']);
  });

  describe('the least a card may show', () => {
    const videos = memoryPhotos('2019-03-05', 40, { isVideo: true });

    it('should be the same for a kind that sets no bar of its own', async () => {
      expect(await picksOf(memoryPhotos('2019-03-04', MIN_PHOTOS - 1))).toEqual([]);
      expect(await picksOf(memoryPhotos('2019-03-04', MIN_PHOTOS))).toEqual([MIN_PHOTOS]);
    });

    it('should not count videos that the card leaves out', async () => {
      expect(await picksOf([...memoryPhotos('2019-03-04', 9), ...videos], 12)).toEqual([]);
      expect(await picksOf([...memoryPhotos('2019-03-04', 9), ...videos], 11)).toEqual([11]);
    });

    it('should count a burst once', async () => {
      const burst = memoryPhotos('2019-03-05', 20, {}, { minutes: 0.05 });

      expect(await picksOf([...memoryPhotos('2019-03-04', 5), ...burst], 7)).toEqual([]);
      expect(await picksOf([...memoryPhotos('2019-03-04', 5), ...burst], 6)).toEqual([6]);
    });

    it('should count photos that look the same once', async () => {
      const alike = memoryPhotos('2019-03-04', 6, {}, { minutes: 5 });
      const other = memoryPhoto('2019-03-05T12:00');
      const embeddings = () => new Map(alike.map(({ id }) => [id, [1, 0]])).set(other.id, [0, 1]);

      expect(await picksOf([...alike, other], 3, embeddings)).toEqual([]);
      expect(await picksOf([...alike, other], 2, embeddings)).toEqual([2]);
    });

    it('should compare no photos for a card that could not reach it', async () => {
      const loadEmbeddings = vi.fn(() => new Map());

      expect(await picksOf([...memoryPhotos('2019-03-04', 9), ...videos], 12, loadEmbeddings)).toEqual([]);
      expect(loadEmbeddings).not.toHaveBeenCalled();
    });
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
    const photos = memoryPhotos('2019-03-04', 12);
    const birthday = onShow(photos.slice(0, 1), { rank: undefined });
    const small = kind('small', [candidate('small', { photos: photos.slice(1, 5) })], { lane: MemoryLane.Birthday });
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
    const start = '2025-01-01';
    const threeYears = daysFrom(start, 3 * 365);

    it('should start one at a time, without holding back other cards', async () => {
      const trips = kind('trips', [
        candidate('trip 1', { photos: memoryPhotos('2001-03-04', 4) }),
        candidate('trip 2', { photos: memoryPhotos('2002-03-04', 4) }),
      ]);

      const cards = await select([random(letters), trips]);

      expect(cards.map(({ kind }) => kind.lane)).toEqual([
        MemoryLane.EventOrTrip,
        MemoryLane.EventOrTrip,
        MemoryLane.RandomPick,
      ]);
    });

    it.each([
      { count: 1, days: 186 },
      { count: 2, days: 93 },
      { count: 5, days: 38 },
      { count: 30, days: 7 },
      { count: 60, days: 4 },
    ])('should show $count cards $days days apart, year after year', async ({ count, days }) => {
      const kinds = [random(manyKeys(count))];

      const shown = await simulate(threeYears, () => kinds);

      expect(shown[0].from).toBe(start);
      expect(new Set(gapsOf(shown))).toEqual(new Set([days]));
      expect(Math.min(...restsOf(shown))).toBeGreaterThanOrEqual(184);
    });

    it('should never have more than two on show, however many there are', async () => {
      const kinds = [random(manyKeys(200))];

      const shown = await simulate(daysFrom(start, 250), () => kinds);

      expect(mostOnShow(shown)).toBe(2);
      expect(Math.max(...gapsOf(shown))).toBeLessThanOrEqual(2);
      expect(Math.min(...restsOf(shown))).toBeGreaterThanOrEqual(184);
    });

    it('should set the pace by the cards of all kinds that meet their bar', async () => {
      const kinds = [
        random(manyKeys(20)),
        random([...letters, 'poor 1', 'poor 2'], {
          name: 'people' as MemoryKindName,
          passes: ({ key }) => key.length === 1,
        }),
      ];

      const shown = await simulate(daysFrom(start, 180), () => kinds);

      expect(new Set(gapsOf(shown))).toEqual(new Set([7]));
      expect(shown.map(({ key }) => key).filter((key) => key.startsWith('poor'))).toEqual([]);
    });

    it('should speed up within a week, and without a burst, when cards are added', async () => {
      const [few, many] = [[random(manyKeys(3))], [random(manyKeys(30))]];
      const change = '2025-02-01';

      const shown = await simulate(threeYears, (night) => (night < change ? few : many));

      const after = shown.filter(({ from }) => from > '2025-02-04');
      expect(daysBetween(change, after[0].from)).toBeLessThanOrEqual(10);
      expect(new Set(gapsOf(after))).toEqual(new Set([7]));
    });

    it('should slow down when cards go, once the ones left have had their rest', async () => {
      const [many, few] = [[random(manyKeys(30))], [random(manyKeys(5))]];
      const change = '2025-05-01';

      const shown = await simulate(threeYears, (night) => (night < change ? many : few));

      const after = shown.filter(({ from }) => from > '2025-05-04');
      expect(Math.min(...gapsOf(after))).toBeGreaterThanOrEqual(38);
      expect(Math.max(...gapsOf(after))).toBeLessThanOrEqual(190);
      expect(Math.max(...gapsOf(after.filter(({ from }) => from > '2026-01-01')))).toBeLessThanOrEqual(45);
    });

    it('should add nothing when the job runs again', async () => {
      const kinds = [random(manyKeys(30))];
      const nights = daysFrom(start, 60);

      const once = await simulate(nights, () => kinds);
      const thrice = await simulate(
        nights.flatMap((night) => [night, night, night]),
        () => kinds,
      );

      expect(thrice).toEqual(once);
    });

    it('should carry on at the same pace after missed nights, without catching up', async () => {
      const kinds = [random(manyKeys(30))];
      const nights = daysFrom(start, 120).filter((night) => night < '2025-02-01' || night >= '2025-03-01');

      const shown = await simulate(nights, () => kinds);

      const after = shown.filter(({ from }) => from >= '2025-03-01');
      expect(after[0].from).toBe('2025-03-01');
      expect(new Set(gapsOf(after))).toEqual(new Set([7]));
    });

    it('should make no difference to the pace when a night is missed here and there', async () => {
      const kinds = [random(manyKeys(30))];
      const nights = daysFrom(start, 120);

      const shown = await simulate(
        nights.filter((_, index) => index % 3 === 0),
        () => kinds,
      );

      expect(shown.length).toBeGreaterThan(10);
      expect(new Set(gapsOf(shown))).toEqual(new Set([7]));
    });

    it('should keep its distance from a later card already made', async () => {
      const kinds = [random(manyKeys(30))];
      const server = newServer();
      await simulate(['2025-03-10'], () => kinds, { server });
      server.nextDrawOn = undefined;

      expect(await simulate(['2025-03-04'], () => kinds, { server })).toEqual([]);
    });

    it('should make the same choice each time, and another on another day', async () => {
      const choices = [];
      for (const day of ['2025-03-04', '2025-03-04', '2025-04-04', '2025-05-04', '2025-06-04', '2025-07-04']) {
        choices.push(...keys(await select([random(letters)], { day })));
      }

      expect(choices[1]).toBe(choices[0]);
      expect(new Set(choices).size).toBeGreaterThan(1);
    });

    it('should try another when one repeats or shares photos', async () => {
      const photos = memoryPhotos('2005-03-04', 4);
      const kinds = [
        kind('random', [candidate('repeat'), candidate('same photos', { photos }), candidate('good')], {
          lane: MemoryLane.RandomPick,
        }),
        kind('trip', [candidate('trip', { photos })]),
      ];
      const history = { repeat: { kind: 'random', shownOn: '2025-01-01' } };

      expect(keys(await select(kinds, { history }))).toEqual(['trip', 'good']);
    });

    it('should try again the next day when every card due shares photos with one on show', async () => {
      const photos = memoryPhotos('2005-03-04', 4);
      const picks = kind('random', [candidate('pick', { photos })], { lane: MemoryLane.RandomPick });
      const trip = kind('trip', [candidate('trip', { photos })]);

      const shown = await simulate(['2025-03-04', '2025-03-08'], (night) =>
        night === '2025-03-04' ? [trip, picks] : [picks],
      );

      expect(shown.map(({ key }) => key)).toContain('pick');
    });

    it.each([0, 1, 5, 30])('should ask for the cards about once a week when there are %i', async (count) => {
      const picks = random(manyKeys(count));
      const generate = vi.fn(picks.generate);

      await simulate(daysFrom(start, 364), () => [{ ...picks, generate }]);

      expect(generate.mock.calls.length).toBeGreaterThanOrEqual(52);
      expect(generate.mock.calls.length).toBeLessThanOrEqual(62);
    });

    it('should ask again on the next run when a kind failed', async () => {
      const picks = random(manyKeys(30));
      const broken = random([], {
        generate: () => {
          throw new Error('broken');
        },
      });
      const onError = vi.fn();

      const shown = await simulate(daysFrom(start, 3), (night) => [night === start ? broken : picks], { onError });

      expect(onError).toHaveBeenCalled();
      expect(shown.map(({ from }) => from)).toEqual(['2025-01-02']);
    });

    it('should leave the next draw as it was when no random kind is asked for', async () => {
      const server = { history: {}, nextDrawOn: '2025-03-01' };

      await simulate(['2025-03-04'], () => [kind('trip', [])], { server });

      expect(server.nextDrawOn).toBe('2025-03-01');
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
