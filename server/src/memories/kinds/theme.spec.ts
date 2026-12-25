import { MEMORY_MODEL } from 'src/memories/clip-model.js';
import { activity, theme } from 'src/memories/kinds/theme.js';
import type { MemoryContext, MemoryPhoto } from 'src/memories/memory-kind.js';
import { newPhotoPicker } from 'src/memories/photo-picker.js';
import { themes } from 'src/memories/themes.js';
import { memoryCards, memoryContext, memoryDay } from 'test/factories/memory-context.factory.js';
import { memoryPhotos } from 'test/factories/memory-photo.factory.js';

const [beach] = themes;
const workshop = themes.find(({ activity }) => activity?.name === 'DIY')!;

/** one photo a day */
const daily = (count: number, overrides: Partial<MemoryPhoto> = {}) =>
  Array.from({ length: count }, (_, index) =>
    memoryPhotos(memoryDay('2015-01-01').plus({ days: index }).toISODate(), 1, overrides),
  ).flat();

/** a library in which the given photos match the first theme and nothing matches the others */
const setup = (photos: MemoryPhoto[], matches: { id: string }[], overrides: Partial<MemoryContext> = {}) => {
  const encodeText = vi.fn((text: string) => Promise.resolve(JSON.stringify([text])));
  const getThemeMatches = vi.fn((_: string, { embedding }: { embedding: string; limit: number }) =>
    Promise.resolve(embedding === JSON.stringify([beach.prompt]) ? matches.map(({ id }) => ({ assetId: id })) : []),
  );
  const stored = new Map<string, unknown>();
  const systemMetadata = {
    get: (key: string) => Promise.resolve(stored.get(key)),
    set: (key: string, value: unknown) => Promise.resolve(stored.set(key, value)),
  };
  const context = memoryContext('2025-03-04', photos, {
    clipModel: MEMORY_MODEL,
    repositories: { memory: { getThemeMatches }, machineLearning: { encodeText }, systemMetadata } as never,
    ...overrides,
  });
  return { context, encodeText, getThemeMatches };
};

const cards = (context: MemoryContext) => memoryCards(theme, context);

const limitFor = async (photos: MemoryPhoto[]) => {
  const { context, getThemeMatches } = setup(photos, []);
  await theme.generate(context);
  return getThemeMatches.mock.calls[0]?.[1].limit;
};

/** a new run, with the library loaded again */
const onNight = (context: MemoryContext, day: string, photos = context.library.photos): MemoryContext => ({
  ...context,
  target: memoryDay(day),
  library: { ...context.library, photos },
});

describe('theme', () => {
  it('should make a card of the photos that match', async () => {
    const photos = daily(3000);
    const matches = photos.slice(100, 120);

    const [card, ...others] = await cards(setup(photos, matches).context);

    expect(others).toEqual([]);
    expect(card.title).toBe(beach.title);
    expect(card.pick?.isMatched).toBe(true);
    expect(card.photos.map(({ id }) => id)).toEqual(matches.map(({ id }) => id));
  });

  it('should need fifteen different days', async () => {
    const photos = daily(3000);
    const sameDay = memoryPhotos('2024-06-01', 10);

    const tooFew = setup([...photos, ...sameDay], [...photos.slice(0, 13), ...sameDay]);
    const enough = setup([...photos, ...sameDay], [...photos.slice(0, 14), ...sameDay]);

    expect(await cards(tooFew.context)).toHaveLength(0);
    expect(await cards(enough.context)).toHaveLength(1);
  });

  it('should count days after near-duplicates have gone', async () => {
    const photos = daily(3000);
    const matches = photos.slice(0, 20);
    const picker = newPhotoPicker((ids) => Promise.resolve(new Map(ids.map((id) => [id, [1, 0]]))));

    expect(await cards(setup(photos, matches, { picker }).context)).toHaveLength(0);
  });

  it('should leave out matches that are not in the library, such as photos of a hidden person', async () => {
    const photos = daily(3000);

    const { context } = setup(photos, [...photos.slice(0, 14), { id: 'hidden' }]);

    expect(await cards(context)).toHaveLength(0);
  });

  it('should have no cards when no photo has an embedding', async () => {
    expect(await cards(setup(daily(3000), []).context)).toEqual([]);
  });

  it.each([{ clipModel: undefined }, { clipModel: 'ViT-B-32__openai' }])(
    'should stay out of the way when the model is $clipModel',
    async ({ clipModel }) => {
      const photos = daily(3000);
      const { context, encodeText, getThemeMatches } = setup(photos, photos.slice(0, 20), { clipModel });

      expect(await theme.generate(context)).toEqual([]);
      expect(encodeText).not.toHaveBeenCalled();
      expect(getThemeMatches).not.toHaveBeenCalled();
    },
  );

  it.each(['ViT-B-16-SigLIP2::webli', 'immich-app/ViT-B-16-SigLIP2__webli'])(
    'should know the model as %s',
    async (clipModel) => {
      const photos = daily(3000);

      expect(await cards(setup(photos, photos.slice(0, 20), { clipModel }).context)).toHaveLength(1);
    },
  );

  it('should look only at the closest photos, fewer of them in a small library', async () => {
    expect(await limitFor(daily(1000))).toBeUndefined();
    expect(await limitFor(daily(3000))).toBe(30);
    expect(await limitFor([...daily(3000), ...daily(3000, { isVideo: true })])).toBe(30);
    expect(await limitFor(memoryPhotos('2015-01-01', 30_000))).toBe(200);
  });

  it('should search once for all the days of a run', async () => {
    const photos = daily(3000);
    const { context, getThemeMatches } = setup(photos, photos.slice(0, 20));

    const first = await theme.generate(context);
    const second = await theme.generate({ ...context, target: memoryDay('2025-03-05') });

    expect(second).toEqual(first);
    expect(getThemeMatches).toHaveBeenCalledTimes(themes.length);
  });

  describe('on later nights', () => {
    it('should search again only after a week, or with another model', async () => {
      const photos = daily(3000);
      const { context, getThemeMatches } = setup(photos, photos.slice(0, 20));
      const first = await theme.generate(context);
      const searches = () => getThemeMatches.mock.calls.length / themes.length;

      expect(await theme.generate(onNight(context, '2025-03-10'))).toEqual(first);
      expect(searches()).toBe(1);
      await theme.generate(onNight(context, '2025-03-11'));
      expect(searches()).toBe(2);
      await theme.generate({ ...onNight(context, '2025-03-12'), clipModel: 'immich-app/ViT-B-16-SigLIP2__webli' });
      expect(searches()).toBe(3);
    });

    it('should leave out photos that have gone since', async () => {
      const photos = daily(3000);
      const { context } = setup(photos, photos.slice(0, 20));
      await theme.generate(context);

      const [card] = await theme.generate(onNight(context, '2025-03-05', photos.slice(3)));

      expect(card.photos.map(({ id }) => id)).toEqual(photos.slice(3, 20).map(({ id }) => id));
    });

    it('should try again the next night when the search failed', async () => {
      const photos = daily(3000);
      const { context, encodeText } = setup(photos, photos.slice(0, 20));
      encodeText.mockRejectedValueOnce(new Error('down'));

      await expect(theme.generate(context)).rejects.toThrow('down');
      expect(await theme.generate(onNight(context, '2025-03-05'))).toHaveLength(1);
    });
  });
});

describe('activity', () => {
  const [saturday, sunday, monday] = ['2024-03-02', '2024-03-03', '2024-03-04'];
  const [ON_TOPIC, OFF_TOPIC] = [
    [1, 0],
    [0, 1],
  ];

  /** the workshop theme matches `matches`, and leans towards every photo but `others` */
  const activityCards = async (matches: MemoryPhoto[], sameDays: MemoryPhoto[] = [], others: MemoryPhoto[] = []) => {
    const photos = [...daily(3000), ...matches, ...sameDays, ...others];
    const { context } = setup(photos, []);
    Object.assign(context.repositories, {
      machineLearning: {
        encodeText: (text: string) => Promise.resolve(JSON.stringify(text === workshop.prompt ? ON_TOPIC : OFF_TOPIC)),
      },
      memory: {
        getThemeMatches: (_: string, { margin, confusers }: { margin: number; confusers: string[] }) =>
          Promise.resolve(
            margin === workshop.margin && confusers.length === workshop.confusers.length
              ? matches.map(({ id }) => ({ assetId: id }))
              : [],
          ),
        getEmbeddings: (ids: string[]) =>
          Promise.resolve(
            ids.map((assetId) => ({
              assetId,
              embedding: JSON.stringify(others.some(({ id }) => id === assetId) ? OFF_TOPIC : ON_TOPIC),
            })),
          ),
      },
    });
    const cards = await memoryCards(activity, context);
    return cards.filter(({ key }) => key.startsWith(`activity:${workshop.title}`));
  };

  it('should be a weekend of one activity, with its other photos but none of anything else', async () => {
    const matches = [...memoryPhotos(saturday, 2), ...memoryPhotos(sunday, 1)];
    const alike = [...memoryPhotos(saturday, 3, {}, { minutes: 47 }), ...memoryPhotos(sunday, 3, {}, { minutes: 47 })];
    const dinner = memoryPhotos(sunday, 5, {}, { minutes: 13 });

    const [card, ...others] = await activityCards(matches, alike, dinner);

    expect(others).toEqual([]);
    expect(card.title).toBe(workshop.activity!.weekend);
    expect(card.covers).toEqual([{ from: saturday, to: sunday }]);
    expect(card.pick).toMatchObject({ isMatched: true, about: [workshop.prompt] });
    expect(card.photos.map(({ id }) => id).toSorted()).toEqual([...matches, ...alike].map(({ id }) => id).toSorted());
  });

  it('should keep a weekend apart from the days beside it', async () => {
    const days = [sunday, monday].map((day) => memoryPhotos(day, 8));

    const cards = await activityCards(days.flat());

    expect(cards.map(({ covers }) => covers)).toEqual([sunday, monday].map((day) => [{ from: day, to: day }]));
    expect(new Set(cards.map(({ title }) => title))).toEqual(new Set([`A day of ${workshop.activity!.name}`]));
  });

  it('should need more than one moment of it, and six photos', async () => {
    const [first, second] = memoryPhotos(saturday, 2);
    const later = memoryPhotos(saturday, 6, {}, { minutes: 37 });

    expect(await activityCards([first], later)).toHaveLength(0);
    expect(await activityCards([first, second], later.slice(3))).toHaveLength(0);
    expect(await activityCards([first, second], later)).toHaveLength(1);
  });
});
