import type { MemoryPhoto } from 'src/memories/memory-kind.js';
import { newPhotoPicker } from 'src/memories/photo-picker.js';
import { memoryPhoto, memoryPhotos } from 'test/factories/memory-photo.factory.js';

const picker = (embeddings: Record<string, number[]> = {}) =>
  newPhotoPicker((ids) =>
    Promise.resolve(new Map(ids.filter((id) => id in embeddings).map((id) => [id, embeddings[id]]))),
  );
const ids = (photos: MemoryPhoto[]) => photos.map(({ id }) => id);

/** picks where some of the photos look like paperwork */
const pickWithout = (photos: MemoryPhoto[], paperwork: MemoryPhoto[]) =>
  newPhotoPicker(
    () => Promise.resolve(new Map(paperwork.map(({ id }) => [id, [1, 0]]))),
    () => Promise.resolve(([value]) => value === 1),
  ).pick(photos);

const seen = (shown: MemoryPhoto[]) => new Set(ids(shown));

describe('photo picker', () => {
  it('should return photos in chronological order, whatever order they arrive in', async () => {
    const photos = memoryPhotos('2019-03-04', 5);

    const picked = await picker().pick([photos[3], photos[0], photos[4], photos[2], photos[1]]);

    expect(picked!.assetIds).toEqual(ids(photos));
  });

  it('should keep one of a burst', async () => {
    const burst = ['09:00:00', '09:00:02', '09:00:04'].map((time) => memoryPhoto(`2019-03-04T${time}`));
    const later = memoryPhoto('2019-03-04T15:00:00');

    const picked = await picker().pick([...burst, later]);

    expect(picked!.assetIds).toHaveLength(2);
    expect(picked!.assetIds).toContain(later.id);
  });

  it.each([
    ['much alike within the hour', '2019-03-04T09:40', 0.9, 1],
    ['much alike later that day', '2019-03-04T18:00', 0.9, 2],
    ['all but identical, years apart', '2023-03-04T09:00', 0.99, 1],
    ['different within the hour', '2019-03-04T09:40', 0.8, 2],
  ])('should judge photos that are %s', async (_, takenAt, similarity, count) => {
    const [first, second] = [memoryPhoto('2019-03-04T09:00'), memoryPhoto(takenAt)];
    const embeddings = { [first.id]: [1, 0], [second.id]: [similarity, Math.sqrt(1 - similarity ** 2)] };

    const picked = await picker(embeddings).pick([first, second]);

    expect(picked!.assetIds).toHaveLength(count);
  });

  it('should drop a photo that Immich already matched as a duplicate', async () => {
    const photos = memoryPhotos('2019-03-04', 2, { duplicateId: 'same' });

    expect((await picker().pick(photos))!.assetIds).toHaveLength(1);
  });

  describe('photos shown before', () => {
    const photos = memoryPhotos('2019-03-04', 30, {}, { minutes: 20 });

    it('should come after all others, favourites too', async () => {
      const [favourite, ...others] = photos.map((photo, index) => ({ ...photo, isFavorite: index === 0 }));

      const picked = await picker().pick([favourite, ...others], { limit: 29, seen: [seen([favourite])] });

      expect(picked!.assetIds).toEqual(ids(others));
    });

    it('should fill the card when the others run out, those of the last set at the very end', async () => {
      const elsewhere = seen(photos.slice(0, 20));
      const lastTime = seen(photos.slice(10, 20));

      const picked = await picker().pick(photos, { limit: 20, seen: [elsewhere, lastTime] });

      expect(picked!.assetIds).toEqual(ids([...photos.slice(0, 10), ...photos.slice(20)]));
    });

    it('should count for photos that look the same', async () => {
      const [shown, alike, other] = ['09:00', '09:40', '15:00'].map((time) => memoryPhoto(`2019-03-04T${time}`));
      const embeddings = { [shown.id]: [1, 0], [alike.id]: [1, 0], [other.id]: [0, 1] };

      const picked = await picker(embeddings).pick([shown, alike, other], { limit: 1, seen: [seen([shown])] });

      expect(picked!.assetIds).toEqual([other.id]);
    });
  });

  it('should prefer favourites', async () => {
    const photos = memoryPhotos('2019-03-04', 30, {}, { minutes: 20 });
    const favourites = [photos[7], photos[8], photos[9]];
    for (const photo of favourites) {
      photo.isFavorite = true;
    }

    const picked = await picker().pick(photos, { limit: 5 });

    expect(picked!.assetIds).toEqual(expect.arrayContaining(ids(favourites)));
    expect(picked!.assetIds).toHaveLength(5);
  });

  it('should spread over the whole period instead of taking one busy day', async () => {
    const busy = memoryPhotos('2019-03-04', 40, {}, { minutes: 20 });
    const quiet = ['2019-03-05', '2019-03-06', '2019-03-07'].map((day) => memoryPhoto(`${day}T12:00`));

    const picked = await picker().pick([...busy, ...quiet], { limit: 8, groupBy: ({ day }) => day });

    expect(picked!.assetIds).toEqual(expect.arrayContaining(ids(quiet)));
  });

  it('should keep videos to a fifth of the card', async () => {
    const videos = memoryPhotos('2019-03-04', 10, { isVideo: true });
    const photos = memoryPhotos('2019-03-05', 12);

    const picked = await picker().pick([...videos, ...photos]);

    const videoCount = picked!.assetIds.filter((id) => ids(videos).includes(id)).length;
    expect(videoCount).toBe(3);
    expect(picked!.assetIds).toHaveLength(15);
  });

  it('should never put a video on the cover', async () => {
    const videos = memoryPhotos('2019-03-04', 1, { isVideo: true, isFavorite: true });
    const photos = memoryPhotos('2019-03-05', 4);

    const picked = await picker().pick([...videos, ...photos]);

    expect(picked!.assetIds).toContain(videos[0].id);
    expect(ids(photos)).toContain(picked!.coverAssetId);
  });

  it('should make nothing of a day with only videos', async () => {
    expect(await picker().pick(memoryPhotos('2019-03-04', 6, { isVideo: true }))).toBeUndefined();
  });

  it('should put a favourite on the cover', async () => {
    const photos = memoryPhotos('2019-03-04', 6);
    photos[4].isFavorite = true;

    expect((await picker().pick(photos))!.coverAssetId).toBe(photos[4].id);
  });

  it('should let a kind say which photos it prefers', async () => {
    const photos = memoryPhotos('2019-03-04', 10);

    const picked = await picker().pick(photos, { limit: 1, prefer: ({ id }) => (id === photos[6].id ? 1 : 0) });

    expect(picked!.assetIds).toEqual([photos[6].id]);
  });

  it('should keep to a limit for each group, even with favourites', async () => {
    const busy = memoryPhotos('2019-03-04', 12, { isFavorite: true });
    const quiet = memoryPhotos('2019-03-05', 12);

    const picked = await picker().pick([...busy, ...quiet], { atMost: [{ count: 2, groupBy: ({ day }) => day }] });

    expect(picked!.photos.map(({ day }) => day)).toEqual(['2019-03-04', '2019-03-04', '2019-03-05', '2019-03-05']);
  });

  describe('paperwork', () => {
    it('should leave it out', async () => {
      const photos = memoryPhotos('2019-03-04', 6, {}, { minutes: 20 });

      const card = await pickWithout(photos, [photos[2]]);

      expect(card!.assetIds).toEqual(ids(photos.filter((photo) => photo !== photos[2])));
    });

    it('should keep a favourite, whatever it looks like', async () => {
      const photos = memoryPhotos('2019-03-04', 6, {}, { minutes: 20 });
      photos[2].isFavorite = true;

      expect((await pickWithout(photos, [photos[2]]))!.assetIds).toEqual(ids(photos));
    });

    it('should make nothing of a day with only paperwork', async () => {
      const photos = memoryPhotos('2019-03-04', 6, {}, { minutes: 20 });

      expect(await pickWithout(photos, photos)).toBeUndefined();
    });
  });

  describe('moments', () => {
    it('should count a run of shots as one moment', async () => {
      const photos = [...memoryPhotos('2019-03-04', 8, {}, { minutes: 1 }), memoryPhoto('2019-03-04T16:00')];

      expect(await picker().moments(photos)).toHaveLength(2);
    });

    it('should not count the same view again later in the day', async () => {
      const photos = memoryPhotos('2019-03-04', 3, {}, { minutes: 120 });
      const views = { [photos[0].id]: [1, 0], [photos[1].id]: [0, 1], [photos[2].id]: [1, 0] };

      expect(await picker(views).moments(photos)).toHaveLength(2);
    });
  });
});
