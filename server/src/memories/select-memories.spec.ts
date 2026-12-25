import { countBy, groupBy } from 'lodash-es';
import { addDays } from 'src/memories/days.js';
import type { MemoryHistory } from 'src/memories/history.js';
import { memoryKinds } from 'src/memories/kinds/index.js';
import {
  MIN_PHOTOS,
  MemoryLane,
  RANDOM_PICK_DAYS,
  RANDOM_PICK_REPEAT_DAYS,
  RANDOM_PICK_REST_DAYS,
  type MemoryCandidate,
  type MemoryKind,
  type MemoryKindName,
  type MemoryPhoto,
} from 'src/memories/memory-kind.js';
import { newPhotoPicker, type PhotoPicker } from 'src/memories/photo-picker.js';
import { APART_DAYS, LANE_SIZE, familyOf, selectMemories, type ActiveMemory } from 'src/memories/select-memories.js';
import {
  countOnShow,
  daysFrom,
  memoryContext,
  newServer,
  runNights,
  type ShownMemory,
} from 'test/factories/memory-context.factory.js';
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

const select = (
  kinds: MemoryKind[],
  {
    day = '2025-03-04',
    history = {},
    active = [],
    picker,
  }: { day?: string; history?: MemoryHistory; active?: ActiveMemory[]; picker?: PhotoPicker } = {},
) =>
  selectMemories({
    context: memoryContext(day, [], picker && { picker }),
    kinds,
    history,
    active,
    onError: vi.fn(),
  });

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

/** a random pick with photos of its own, from a year of its own */
const randomPick = (key: string, index: number, overrides: Partial<MemoryCandidate> = {}) => {
  const day = `${1950 + (index % 70)}-03-04`;
  return candidate(key, {
    photos: memoryPhotos(day, 40),
    memoryAt: new Date(day),
    showDays: RANDOM_PICK_DAYS,
    ...overrides,
  });
};

const random = (keys: string[], overrides: Partial<MemoryKind> = {}) =>
  kind(
    'random',
    keys.map((key, index) => randomPick(key, index)),
    { lane: MemoryLane.RandomPick, repeatAfterDays: RANDOM_PICK_REPEAT_DAYS, ...overrides },
  );

const picksOf = async (photos: MemoryPhoto[], minPhotos?: number, loadEmbeddings = () => new Map()) => {
  const selected = await selectMemories({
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

const countByKind = (cards: Awaited<ReturnType<typeof select>>) => countBy(cards, ({ kind }) => kind.name);

const manyKeys = (count: number) => Array.from({ length: count }, (_, index) => `card ${index}`);

const picksOfKind = (name: MemoryKindName, count: number) =>
  manyKeys(count).map((key, index) => randomPick(`${name} ${key}`, index));

/** a history in which a card showed the first `count` of its photos three months before the tests on variety */
const shownFirst = (card: MemoryCandidate, count: number) => ({
  [card.key]: { kind: 'theme', shownOn: '2025-04-01', photos: card.photos.slice(0, count).map(({ id }) => id) },
});

const isDated = ({ lane }: ShownMemory) => lane !== MemoryLane.RandomPick;

/** `count` dated cards that start on the days given and are about nothing else in the tests */
const dated = (starts: string[], count: number) => {
  const cards = starts.map((day) =>
    manyKeys(count).map((key, index) =>
      candidate(`dated ${day} ${key}`, { photos: memoryPhotos(`${1900 + index}-01-01`, 4) }),
    ),
  );
  return kind('dated', [], { generate: ({ target }) => cards[starts.indexOf(target.toISODate())] ?? [] });
};

const after = (count: number) => addDays('2025-03-04', count);

const filler = (assets: MemoryPhoto[], overrides: Partial<ActiveMemory> = {}) =>
  onShow(assets, { rank: MemoryLane.RandomPick + 0.5, from: '2025-03-01', to: '2025-03-07', ...overrides });

const shownWith = (photos: MemoryPhoto[]): MemoryHistory => ({
  card: { kind: 'random', shownOn: '2025-03-04', photos: photos.map(({ id }) => id) },
});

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

  it('should drop an outing with a hidden person, but not a card about a longer time', async () => {
    const photos = memoryPhotos('2019-03-04', 8, { isWithHidden: true });

    const cards = await select([
      kind('trip', [candidate('outing', { photos })]),
      kind('best_of_month', [candidate('month', { photos })]),
    ]);

    expect(keys(cards)).toEqual(['month']);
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
    const start = '2025-01-01';
    const days = daysFrom(start, 365);

    it('should make up for the dated cards that are missing, and come after them', async () => {
      const cards = await select([random(manyKeys(20)), dated(['2025-03-04'], 2)]);

      expect(cards.map(({ kind }) => kind.name)).toEqual(['dated', 'dated', 'random', 'random', 'random']);
    });

    it('should count birthdays and the cards already on show, but not one that ends before', async () => {
      const birthday = onShow(memoryPhotos('2001-01-01', 4), { id: 'birthday', rank: undefined });
      const over = onShow(memoryPhotos('2002-01-01', 4), { id: 'over', from: '2025-03-01', to: '2025-03-03' });

      expect(await select([random(manyKeys(20))], { active: [birthday, over] })).toHaveLength(LANE_SIZE - 1);
    });

    it('should not be asked for when there are enough dated cards', async () => {
      const picks = random(manyKeys(20));
      const generate = vi.fn(picks.generate);

      const cards = await select([{ ...picks, generate }, dated(['2025-03-04'], LANE_SIZE)]);

      expect(cards).toHaveLength(LANE_SIZE);
      expect(generate).not.toHaveBeenCalled();
    });

    it('should show every card of a small library, and no more', async () => {
      expect(await select([random(manyKeys(3))])).toHaveLength(3);
    });

    it(
      'should keep the lane full from the first day, and change it a little at a time',
      { timeout: 30_000 },
      async () => {
        const picks = [random(manyKeys(150)), dated(['2025-02-10', '2025-06-01'], 3)];

        const shown = await runNights(days, () => picks, { once: true });

        expect(Math.min(...countOnShow(shown, days))).toBe(LANE_SIZE);
        const fillers = shown.filter((card) => !isDated(card));
        const ends = fillers.filter(({ from }) => from === start).map(({ to }) => to);
        expect(new Set(ends).size).toBe(LANE_SIZE);
        const starts = Object.values(groupBy(fillers, ({ from }) => from)).map((cards) => cards.length);
        const quiet = countOnShow(
          shown.filter((card) => isDated(card)),
          days,
        ).filter((count) => count === 0).length;
        expect(starts.filter((count) => count > 1).length).toBeLessThan(quiet / 20);
      },
    );

    it('should mix kinds and years', async () => {
      const [many, few] = [random(manyKeys(20)), random(['a', 'b'], { name: 'few' as MemoryKindName })];
      expect(countByKind(await select([many, few]))).toEqual({ random: 3, few: 2 });

      const sameYear = manyKeys(20).map((key) => randomPick(key, 0));
      const others = manyKeys(4).map((key, index) => randomPick(`other ${key}`, index + 1));
      const cards = await select([random([], { generate: () => [...sameYear, ...others] })]);
      expect(new Set(cards.map(({ candidate }) => candidate.memoryAt.getTime())).size).toBe(LANE_SIZE);
    });

    describe('about much the same', () => {
      const allKinds = memoryKinds.map(({ name }) => name);
      const alike = (name: MemoryKindName) => allKinds.filter((other) => familyOf(other) === familyOf(name));
      const [outings, people] = [alike('trip'), alike('spotlight')];
      const day = addDays('2025-01-01', RANDOM_PICK_REST_DAYS);

      it('should count trips, events and days out as one kind, and cards about people as another', () => {
        expect(outings.toSorted()).toEqual(['back_here', 'day_in', 'event', 'looking_back', 'trip']);
        expect(people.toSorted()).toEqual(['person_year', 'spotlight', 'through_the_years', 'you_two']);
      });

      it.each(outings)('should not add an outing beside a %s while there is something else', async (name) => {
        const active = [filler(memoryPhotos('2001-01-01', 4), { kind: name })];
        const kinds = [
          random([], { name: 'looking_back', generate: () => picksOfKind('looking_back', 9) }),
          random([], { name: 'theme', generate: () => picksOfKind('theme', 1) }),
          random([], { name: 'best_of_month', generate: () => picksOfKind('best_of_month', 1) }),
          random([], { name: 'spotlight', generate: () => picksOfKind('spotlight', 1) }),
          random([], { name: 'activity', generate: () => picksOfKind('activity', 1) }),
        ];

        expect(countByKind(await select(kinds, { active }))).toEqual({
          theme: 1,
          best_of_month: 1,
          spotlight: 1,
          activity: 1,
        });
      });

      it('should bring a card back early with other photos before showing one more alike', async () => {
        const [theme] = picksOfKind('theme', 1);
        const kinds = [
          random([], { name: 'looking_back', generate: () => picksOfKind('looking_back', 9) }),
          random([], { name: 'theme', generate: () => [theme] }),
        ];

        expect(keys(await select(kinds, { day, history: shownFirst(theme, 20) }))).toContain(theme.key);
        expect(keys(await select(kinds, { day, history: shownFirst(theme, 40) }))).not.toContain(theme.key);
      });

      it('should show more alike before a card with the photos it had last time', async () => {
        const [theme] = picksOfKind('theme', 1);
        const kinds = [
          random([], { name: 'looking_back', generate: () => picksOfKind('looking_back', 9) }),
          random([], { name: 'theme', generate: () => [theme] }),
        ];
        const history = { [theme.key]: { ...shownFirst(theme, 40)[theme.key], shownOn: '2025-01-01' } };

        expect(keys(await select(kinds, { day, history }))).not.toContain(theme.key);
      });
    });

    it('should not show two cards about the same person at once', async () => {
      const about = manyKeys(6).map((key, index) => randomPick(key, index, { personId: index < 4 ? 'alice' : key }));

      expect(await select([random([], { generate: () => about })])).toHaveLength(3);
    });

    it('should show two cards of one title together only when there is nothing else', async () => {
      const porto = manyKeys(6).map((key, index) => randomPick(key, index, { title: 'Porto' }));
      const active = [filler(memoryPhotos('2001-01-01', 4), { title: 'Porto', kind: 'random' })];
      const others = manyKeys(3).map((key, index) => randomPick(`other ${key}`, index + 10));
      // the kind with the fewest on show would otherwise go first
      const picks = [random([], { name: 'trip', generate: () => porto }), random([], { generate: () => others })];

      const cards = await select(picks, { active });

      expect(cards).toHaveLength(LANE_SIZE - 1);
      expect(keys(cards)).toEqual(expect.arrayContaining(others.map(({ key }) => key)));
    });

    it('should turn to the next card when one shows too little', async () => {
      const poor = manyKeys(10).map((key, index) => randomPick(key, index, { photos: memoryPhotos('2001-01-01', 1) }));
      const good = manyKeys(5).map((key, index) => randomPick(`good ${key}`, index));

      const cards = await select([random([], { generate: () => [...poor, ...good] })]);

      expect(keys(cards).filter((key) => key.startsWith('good'))).toHaveLength(LANE_SIZE);
    });

    it('should add nothing when the job runs again', async () => {
      const kinds = [random(manyKeys(60)), dated(['2025-01-20'], 2)];
      const nights = days.slice(0, 60);

      const once = await runNights(nights, () => kinds);
      const thrice = await runNights(
        nights.flatMap((night) => [night, night, night]),
        () => kinds,
      );

      expect(thrice).toEqual(once);
    });

    it('should have the lane ready for a phone that is offline for three days', async () => {
      const shown = await runNights([start], () => [random(manyKeys(60))]);

      expect(countOnShow(shown, daysFrom(start, 4))).toEqual([LANE_SIZE, LANE_SIZE, LANE_SIZE, LANE_SIZE]);
    });

    it('should fill the lane again on the first run after missed nights', async () => {
      const nights = days.slice(0, 120).filter((night) => night < '2025-02-01' || night >= '2025-03-01');

      const kinds = [random(manyKeys(100))];

      const shown = await runNights(nights, () => kinds);

      expect(Math.min(...countOnShow(shown, nights))).toBe(LANE_SIZE);
      expect(Math.max(...countOnShow(shown, nights))).toBe(LANE_SIZE);
    });

    it('should put another card in the place of one the user deleted', async () => {
      const server = newServer();
      const kinds = [random(manyKeys(60))];
      const [deleted] = await runNights([start], () => kinds, { server });
      server.active = server.active.filter(({ from }) => from !== deleted.from);

      const added = await runNights([start], () => kinds, { server });

      expect(added.length).toBeGreaterThan(0);
      expect(added.map(({ key }) => key)).not.toContain(deleted.key);
    });

    it('should carry on when one kind fails', async () => {
      const broken = random([], {
        generate: () => {
          throw new Error('broken');
        },
      });

      expect(await select([broken, random(manyKeys(20))])).toHaveLength(LANE_SIZE);
    });

    describe('coming back', () => {
      const card = randomPick('card', 0);
      const picks = [random([], { generate: () => [card] })];

      it('should rest, and longer with only the same photos to show', async () => {
        const some = shownWith(card.photos.slice(0, 20));
        const most = shownWith(card.photos.slice(0, 30));

        expect(await select(picks, { day: after(RANDOM_PICK_REPEAT_DAYS - 1), history: some })).toHaveLength(0);
        expect(await select(picks, { day: after(RANDOM_PICK_REPEAT_DAYS), history: some })).toHaveLength(1);
        expect(await select(picks, { day: after(RANDOM_PICK_REST_DAYS - 1), history: most })).toHaveLength(0);
        expect(await select(picks, { day: after(RANDOM_PICK_REST_DAYS), history: most })).toHaveLength(1);
      });

      it('should show other photos where it can', async () => {
        const earlier = card.photos.slice(0, 20);

        const [{ picked }] = await select(picks, { day: after(200), history: shownWith(earlier) });

        expect(picked.assetIds).toEqual(card.photos.slice(20).map(({ id }) => id));
      });

      describe('when its other photos are too poor to show', () => {
        const shown = card.photos.slice(0, 20);
        const history = shownWith(shown);
        const isPoor = new Set(card.photos.slice(20).map(({ id }) => id));
        /** every photo looks unlike the others, and the first number is its appeal */
        const picker = newPhotoPicker(
          (ids) =>
            Promise.resolve(
              new Map(
                ids.map((id, index) => [id, [isPoor.has(id) ? 0 : 2, ...ids.map((_, at) => (at === index ? 9 : 0))]]),
              ),
            ),
          undefined,
          () => Promise.resolve({ scorerFor: () => Promise.resolve(([appeal]) => appeal) }),
        );

        it('should rest as long as one with only the same photos', async () => {
          expect(await select(picks, { day: after(RANDOM_PICK_REST_DAYS - 1), history, picker })).toHaveLength(0);

          const [{ picked }] = await select(picks, { day: after(RANDOM_PICK_REST_DAYS), history, picker });
          expect(picked.assetIds).toEqual(shown.map(({ id }) => id));
        });

        it('should give way to every other card', async () => {
          const others = manyKeys(LANE_SIZE).map((key, index) => randomPick(key, index + 1));
          const kinds = [
            random([], { name: 'few' as MemoryKindName, generate: () => [card] }),
            random([], { generate: () => others }),
          ];

          expect(keys(await select(kinds, { day: after(RANDOM_PICK_REST_DAYS), history, picker }))).not.toContain(
            card.key,
          );
        });
      });

      it('should give way to other cards while most of its photos were lately on another one', async () => {
        const [repeat, ...others] = manyKeys(LANE_SIZE + 1).map((key, index) =>
          randomPick(key, index, { photos: memoryPhotos(`${1950 + index}-03-04`, 10) }),
        );
        const shownOnTrip = (count: number): MemoryHistory => ({
          trip: { kind: 'trip', shownOn: '2025-03-04', photos: repeat.photos.slice(0, count).map(({ id }) => id) },
        });
        const few = random([], { name: 'few' as MemoryKindName, generate: () => [repeat] });
        const isShown = async (history: MemoryHistory, count: number, day = after(70)) => {
          const kinds = [few, random([], { generate: () => others.slice(0, count) })];
          return keys(await select(kinds, { day, history })).includes(repeat.key);
        };

        expect(await isShown(shownOnTrip(6), LANE_SIZE)).toBe(false);
        expect(await isShown(shownOnTrip(5), LANE_SIZE)).toBe(true);
        expect(await isShown(shownOnTrip(6), LANE_SIZE, after(RANDOM_PICK_REPEAT_DAYS))).toBe(true);
        expect(await isShown(shownOnTrip(6), LANE_SIZE - 1)).toBe(true);
      });

      it('should give way to cards that have rested, then to those with other photos', async () => {
        const [worn, early, ...rested] = manyKeys(6).map((key, index) => randomPick(key, index));
        const history = {
          [worn.key]: { kind: 'random', shownOn: '2025-01-01', photos: worn.photos.map(({ id }) => id) },
          [early.key]: { kind: 'random', shownOn: '2025-04-01', photos: early.photos.slice(0, 20).map(({ id }) => id) },
        };
        const day = addDays('2025-01-01', RANDOM_PICK_REST_DAYS);
        const kinds = [random([], { generate: () => [worn, early, ...rested] })];

        expect(keys(await select(kinds, { day, history })).toSorted()).toEqual(
          [early, ...rested].map(({ key }) => key).toSorted(),
        );
      });
    });

    describe('about certain days', () => {
      const covers = [{ from: '2019-06-10', to: '2019-06-14' }];
      const past = random([], { generate: () => [randomPick('past', 0, { covers })] });

      const around = (from: string, day: string) =>
        select([random([], { generate: () => [randomPick('past', 0, { covers: [{ from, to: from }] })] })], { day });

      it('should keep away from their anniversary, before and after, across the new year too', async () => {
        expect(await around('2019-06-10', addDays('2025-06-10', -APART_DAYS))).toHaveLength(1);
        expect(await around('2019-06-10', addDays('2025-06-10', 1 - APART_DAYS))).toHaveLength(0);
        expect(await around('2019-06-10', addDays('2025-06-10', APART_DAYS - 1))).toHaveLength(0);
        expect(await around('2019-06-10', addDays('2025-06-10', APART_DAYS))).toHaveLength(1);
        expect(await around('2019-12-30', '2025-01-05')).toHaveLength(0);
        expect(await around('2019-01-02', '2025-12-28')).toHaveLength(0);
      });

      it('should keep away from another card about them', async () => {
        const history = { other: { kind: 'back_here', shownOn: '2025-10-01', covers } };

        expect(await select([past], { day: addDays('2025-10-01', APART_DAYS - 1), history })).toHaveLength(0);
        expect(await select([past], { day: addDays('2025-10-01', APART_DAYS), history })).toHaveLength(1);
      });

      it('should not hold back the dated card about them', async () => {
        const history = { past: { kind: 'random', shownOn: '2025-04-01', covers, photos: [] } };

        expect(await select([trip('2019-06-10', '2019-06-14')], { day: '2025-06-10', history })).toHaveLength(1);
      });
    });

    describe('with the photos of a dated card', () => {
      const photos = memoryPhotos('2019-03-04', 8);
      const trip = kind('trip', [candidate('trip', { photos })]);
      const results = async (active: ActiveMemory) => {
        const cards = await select([trip], { active: [active] });
        return cards.map(({ replaces, cutsShort }) => ({ replaces, cutsShort }));
      };

      it('should end the day before the dated card starts', async () => {
        expect(await results(filler(photos))).toEqual([{ replaces: [], cutsShort: ['active'] }]);
        expect(await results(filler(photos, { from: '2025-03-04' }))).toEqual([
          { replaces: ['active'], cutsShort: [] },
        ]);
      });

      it('should never keep it away', async () => {
        const larger = [...photos, ...memoryPhotos('2020-03-04', 12)];

        expect(await results(filler(larger))).toEqual([{ replaces: [], cutsShort: [] }]);
        expect(await results(filler(photos, { isSaved: true }))).toEqual([{ replaces: [], cutsShort: [] }]);
      });

      it('should not start beside it', async () => {
        const inside = random([], {
          generate: () => [randomPick('inside', 0, { photos: [...photos, ...memoryPhotos('2020-03-04', 12)] })],
        });

        expect(keys(await select([trip, inside]))).toEqual(['trip']);
      });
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
