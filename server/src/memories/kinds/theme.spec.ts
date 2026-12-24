import { theme } from 'src/memories/kinds/theme.js';
import type { MemoryContext, MemoryPhoto } from 'src/memories/memory-kind.js';
import { newPhotoPicker } from 'src/memories/photo-picker.js';
import { THEME_MODEL, themes } from 'src/memories/themes.js';
import { memoryContext, memoryDay } from 'test/factories/memory-context.factory.js';
import { memoryPhotos } from 'test/factories/memory-photo.factory.js';

const [beach] = themes;

/** one photo a day */
const daily = (count: number, overrides: Partial<MemoryPhoto> = {}) =>
  Array.from({ length: count }, (_, index) =>
    memoryPhotos(memoryDay('2015-01-01').plus({ days: index }).toISODate(), 1, overrides),
  ).flat();

/** a library in which the given photos match the first theme and nothing matches the others */
const setup = (photos: MemoryPhoto[], matches: { id: string }[], overrides: Partial<MemoryContext> = {}) => {
  const encodeText = vi.fn((text: string) => Promise.resolve(text));
  const getThemeMatches = vi.fn((_: string, { embedding }: { embedding: string; limit: number }) =>
    Promise.resolve(embedding === beach.prompt ? matches.map(({ id }) => ({ assetId: id })) : []),
  );
  const context = memoryContext('2025-03-04', photos, {
    clipModel: THEME_MODEL,
    repositories: { memory: { getThemeMatches }, machineLearning: { encodeText } } as never,
    ...overrides,
  });
  return { context, encodeText, getThemeMatches };
};

const cards = async (context: MemoryContext) => {
  const passed = [];
  for (const candidate of await theme.generate(context)) {
    if (await theme.passes(candidate, context)) {
      passed.push(candidate);
    }
  }
  return passed;
};

const limitFor = async (photos: MemoryPhoto[]) => {
  const { context, getThemeMatches } = setup(photos, []);
  await theme.generate(context);
  return getThemeMatches.mock.calls[0]?.[1].limit;
};

describe('theme', () => {
  it('should make a card of the photos that match', async () => {
    const photos = daily(3000);
    const matches = photos.slice(100, 120);

    const [card, ...others] = await cards(setup(photos, matches).context);

    expect(others).toEqual([]);
    expect(card.title).toBe(beach.title);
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

  it.each([{ clipModel: undefined }, { clipModel: 'ViT-B-16-SigLIP2__webli' }])(
    'should stay out of the way when the model is $clipModel',
    async ({ clipModel }) => {
      const photos = daily(3000);
      const { context, encodeText, getThemeMatches } = setup(photos, photos.slice(0, 20), { clipModel });

      expect(await theme.generate(context)).toEqual([]);
      expect(encodeText).not.toHaveBeenCalled();
      expect(getThemeMatches).not.toHaveBeenCalled();
    },
  );

  it.each(['ViT-B-32::openai', 'immich-app/ViT-B-32__openai'])('should know the model as %s', async (clipModel) => {
    const photos = daily(3000);

    expect(await cards(setup(photos, photos.slice(0, 20), { clipModel }).context)).toHaveLength(1);
  });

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
});
