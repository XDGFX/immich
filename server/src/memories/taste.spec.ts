import { Kind, type SharedAppeal } from 'src/memories/appeal.js';
import type { MemoryPhoto } from 'src/memories/memory-kind.js';
import { MIN_LIKED, learnTaste } from 'src/memories/taste.js';
import { memoryPhotos } from 'test/factories/memory-photo.factory.js';

/** how much a photo shows of the thing this user likes, how good anyone would find it, and whether people are in it */
const embed = (liking: number, quality: number, isPeople = false) => [liking, quality, isPeople ? 1 : 0, 1];
const lengthOf = (embedding: number[]) => Math.hypot(...embedding);

const shared: SharedAppeal = {
  score: (embedding) => 1 + embedding[1] / lengthOf(embedding),
  kindOf: (embedding) => (embedding[2] ? Kind.People : Kind.Other),
  scorerFor: () => Promise.resolve(shared.score),
  withScore: (score) => ({ scorerFor: () => Promise.resolve(score) }),
};

/** days of ten photos an hour apart, in which the first two show what the user likes, and quality has nothing to do with it */
const library = (days: number, mark: Partial<MemoryPhoto>, { withPeople = false } = {}) => {
  const embeddings = new Map<string, number[]>();
  const photos = Array.from({ length: days }, (_, day) => {
    const date = new Date(Date.UTC(2019, 0, 1 + day)).toISOString().slice(0, 10);
    return memoryPhotos(date, 10, {}, { minutes: 60 }).map((photo, index) => {
      const isWanted = index < 2;
      embeddings.set(
        photo.id,
        embed(
          isWanted ? 0.8 : ((index * 7 + day) % 5) / 10,
          ((index * 3 + day) % 7) / 10,
          withPeople && index % 2 === 1,
        ),
      );
      return isWanted ? { ...photo, ...mark } : photo;
    });
  }).flat();
  const load = vi.fn((ids: string[]) => Promise.resolve(new Map(ids.map((id) => [id, embeddings.get(id)!]))));
  return { photos, embeddings, load };
};

const learnScore = async ({ photos, load }: ReturnType<typeof library>) => {
  const appeal = await learnTaste(shared, photos, load);
  return appeal.scorerFor();
};

const mean = (values: number[]) => values.reduce((total, value) => total + value, 0) / values.length;

describe('taste', () => {
  it.each([
    ['hearted', { isFavorite: true }],
    ['edited', { isEdited: true }],
  ])('should favour what the user has %s', async (_, mark) => {
    const taught = library(MIN_LIKED, mark);

    const score = await learnScore(taught);

    expect(score(embed(0.8, 0.3))).toBeGreaterThan(score(embed(0, 0.3)));
    expect(shared.score(embed(0.8, 0.3))).toBeLessThan(shared.score(embed(0, 0.3)));
  });

  it('should still count how good a photo is to anyone', async () => {
    const taught = library(MIN_LIKED, { isFavorite: true });

    const score = await learnScore(taught);

    expect(score(embed(0.4, 0.6))).toBeGreaterThan(score(embed(0.4, 0)));
  });

  it('should keep the average of each kind, so that liking scenery costs people nothing', async () => {
    const taught = library(MIN_LIKED, { isFavorite: true }, { withPeople: true });

    const score = await learnScore(taught);

    for (const kind of [Kind.People, Kind.Other]) {
      const members = taught.embeddings
        .values()
        .filter((embedding) => shared.kindOf(embedding) === kind)
        .toArray();
      expect(mean(members.map((member) => score(member)))).toBeCloseTo(
        mean(members.map((member) => shared.score(member))),
        5,
      );
    }
  });

  it('should leave the score alone, and load nothing, with few liked photos', async () => {
    const { photos, load } = library(Math.floor(MIN_LIKED / 2) - 1, { isFavorite: true });

    expect(await learnTaste(shared, photos, load)).toBe(shared);
    expect(load).not.toHaveBeenCalled();
  });

  it('should learn nothing from days on which everything is liked', async () => {
    const { photos, load } = library(MIN_LIKED, {});

    expect(
      await learnTaste(
        shared,
        photos.map((photo) => ({ ...photo, isFavorite: true })),
        load,
      ),
    ).toBe(shared);
  });

  it('should never learn from a photo that may show a hidden person', async () => {
    const { photos, load } = library(MIN_LIKED, { isFavorite: true });
    const doubtful = photos.map((photo, index) => ({ ...photo, mayShowHidden: index % 5 === 0 }));

    expect(await learnTaste(shared, doubtful, load)).not.toBe(shared);

    const loaded = new Set(load.mock.calls.flatMap(([ids]) => ids));
    expect(doubtful.filter(({ id, mayShowHidden }) => mayShowHidden && loaded.has(id))).toEqual([]);
  });

  it('should not take other tries at a liked shot for photos that were passed over', async () => {
    const { photos, embeddings, load } = library(MIN_LIKED, { isFavorite: true });
    const retries = photos
      .filter(({ isFavorite }) => isFavorite)
      .flatMap((photo) =>
        [5, 10].map((seconds) => ({
          ...photo,
          id: `retry-${seconds}-${photo.id}`,
          isFavorite: false,
          takenAt: new Date(photo.takenAt.getTime() + seconds * 1000),
        })),
      );
    for (const { id } of retries) {
      embeddings.set(id, embed(0, 0.3));
    }
    const onlyRetries = [...photos.filter(({ isFavorite }) => isFavorite), ...retries];

    expect(await learnTaste(shared, onlyRetries, load)).toBe(shared);
  });
});
