import { BadRequestException } from '@nestjs/common';
import { DateTime } from 'luxon';
import { AssetType, MemoryType, SystemMetadataKey } from 'src/enum.js';
import { MEMORY_MODEL } from 'src/memories/clip-model.js';
import { LANE_SIZE } from 'src/memories/select-memories.js';
import { themes } from 'src/memories/themes.js';
import { Resource } from 'src/resource-paths.js';
import { MemoryService } from 'src/services/memory.service.js';
import { CollectionData, OnThisDayData } from 'src/types.js';
import { AssetFactory } from 'test/factories/asset.factory.js';
import { AuthFactory } from 'test/factories/auth.factory.js';
import { MemoryFactory } from 'test/factories/memory.factory.js';
import { UserFactory } from 'test/factories/user.factory.js';
import { getForMemory } from 'test/mappers.js';
import { factory, newUuid, newUuids } from 'test/small.factory.js';
import { ServiceMocks, expectResourceEvents, newTestService } from 'test/utils.js';

/** a photo every day for years, the last day with four and a favourite from a year ago, with a different run matching each theme */
const setupThemes = (
  mocks: ServiceMocks,
  machineLearning: { enabled?: boolean; clip?: { enabled?: boolean; modelName?: string } },
) => {
  const stored = new Map<SystemMetadataKey, unknown>([[SystemMetadataKey.SystemConfig, { machineLearning }]]);
  mocks.systemMetadata.get.mockImplementation((key) => Promise.resolve(stored.get(key) as never));
  mocks.systemMetadata.set.mockImplementation((key, value) => Promise.resolve(void stored.set(key, value)));

  const assets = Array.from({ length: 3000 }, (_, index) => {
    const localDateTime = DateTime.utc()
      .startOf('day')
      .minus({ years: 1, days: Math.max(0, index - 3) })
      .plus({ hours: index < 4 ? index : 0 })
      .toJSDate();
    return {
      id: newUuid(),
      type: AssetType.Image,
      localDateTime,
      createdAt: localDateTime,
      originalFileName: 'photo.jpg',
      isFavorite: index === 0,
      software: null,
      duplicateId: null,
      stackId: null,
      primaryAssetId: null,
      thumbhash: null,
      exposureTime: null,
      make: 'Canon',
      model: null,
      rating: null,
      latitude: null,
      longitude: null,
      city: null,
      state: null,
      country: null,
    };
  });
  mocks.user.getList.mockResolvedValue([UserFactory.create()]);
  mocks.person.forBirthdayMemories.mockResolvedValue([]);
  mocks.memory.getLibraryAssets.mockResolvedValue(assets);
  mocks.memory.getLibraryPeople.mockResolvedValue([]);
  mocks.memory.getLibraryAlbums.mockResolvedValue([]);
  mocks.memory.getHiddenSightings.mockResolvedValue([]);
  mocks.memory.getWithFaces.mockResolvedValue([]);
  mocks.memory.getUnsaved.mockResolvedValue([]);
  mocks.memory.deleteUnsaved.mockResolvedValue([]);
  mocks.memory.deleteEmpty.mockResolvedValue([]);
  mocks.memory.getActive.mockResolvedValue([]);
  mocks.memory.getEmbeddings.mockResolvedValue([]);
  mocks.memory.create.mockResolvedValue(undefined as never);
  mocks.machineLearning.encodeText.mockResolvedValue('[]');
  let theme = 0;
  mocks.memory.getThemeMatches.mockImplementation(() => {
    const start = 20 * (theme++ % 100);
    return Promise.resolve(assets.slice(start, start + 20).map(({ id }) => ({ assetId: id })));
  });
  return assets;
};

const themeCards = (mocks: ServiceMocks) =>
  mocks.memory.create.mock.calls
    .map(([memory]) => memory)
    .filter(({ data }) => 'kind' in data && data.kind === 'theme');

describe(MemoryService.name, () => {
  let sut: MemoryService;
  let mocks: ServiceMocks;

  beforeEach(() => {
    // at Christmas and New Year, a card about the holiday takes the place of the one about the day
    vi.useFakeTimers({ now: new Date('2025-06-15T08:00:00Z'), toFake: ['Date'] });
    ({ sut, mocks } = newTestService(MemoryService));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('should be defined', () => {
    expect(sut).toBeDefined();
  });

  describe('onMemoryCleanup', () => {
    it('should clean up memories', async () => {
      mocks.memory.cleanup.mockResolvedValue([]);
      await sut.onMemoriesCleanup();
      expect(mocks.memory.cleanup).toHaveBeenCalled();
    });
  });

  it('should tidy the spaces in the name on a birthday card', async () => {
    mocks.systemMetadata.get.mockResolvedValue(null);
    mocks.user.getList.mockResolvedValue([UserFactory.create()]);
    mocks.person.forBirthdayMemories.mockResolvedValue([
      { personGroupId: newUuid(), name: 'Alice  Berg ', birthDate: { year: 1990, month: 5, day: 4 } },
    ] as never);
    mocks.memory.getPersonBirthdayYears.mockResolvedValue([2020]);
    mocks.memory.getPersonAssetsByDate.mockResolvedValue([{ id: newUuid() }]);
    mocks.memory.create.mockResolvedValue(undefined as never);

    await sut.onMemoriesCreate();

    expect(mocks.memory.create.mock.calls[0][0].data).toMatchObject({ personName: 'Alice Berg' });
  });

  describe('onMemoriesCreate (themes)', () => {
    it('should fill the lane with themes, and not search for any when run again', async () => {
      setupThemes(mocks, { clip: { modelName: MEMORY_MODEL } });

      await sut.onMemoriesCreate();

      expect(themeCards(mocks).length).toBeGreaterThanOrEqual(LANE_SIZE);
      mocks.machineLearning.encodeText.mockClear();
      mocks.memory.getThemeMatches.mockClear();

      await sut.onMemoriesCreate();

      expect(mocks.memory.getThemeMatches).not.toHaveBeenCalled();
      const themeTexts = new Set(themes.flatMap(({ prompt, confusers }) => [prompt, ...confusers]));
      const encoded = mocks.machineLearning.encodeText.mock.calls.map(([text]) => text);
      expect(encoded.filter((text) => themeTexts.has(text))).toEqual([]);
    });

    it('should make cards that only fill the lane as seen, so that the app does not announce them', async () => {
      setupThemes(mocks, { clip: { modelName: MEMORY_MODEL } });

      await sut.onMemoriesCreate();

      expect(themeCards(mocks).every(({ seenAt }) => seenAt instanceof Date)).toBe(true);
      const dated = mocks.memory.create.mock.calls
        .map(([memory]) => memory)
        .filter(({ data }) => (data as CollectionData).kind === 'on_this_day');
      expect(dated.length).toBeGreaterThan(0);
      expect(dated.every(({ seenAt }) => !seenAt)).toBe(true);
    });

    it.each([
      { enabled: false, clip: { modelName: MEMORY_MODEL } },
      { clip: { enabled: false, modelName: MEMORY_MODEL } },
      { clip: { modelName: 'ViT-B-32__openai' } },
    ])('should leave themes out with $clip, machine learning $enabled', async (machineLearning) => {
      setupThemes(mocks, machineLearning);

      await sut.onMemoriesCreate();

      expect(mocks.memory.create).toHaveBeenCalled();
      expect(themeCards(mocks)).toEqual([]);
      expect(mocks.machineLearning.encodeText).not.toHaveBeenCalled();
    });

    it('should still make other cards when machine learning is down', async () => {
      setupThemes(mocks, { clip: { modelName: MEMORY_MODEL } });
      mocks.machineLearning.encodeText.mockRejectedValue(new Error('down'));

      await sut.onMemoriesCreate();

      expect(mocks.memory.create).toHaveBeenCalled();
      expect(themeCards(mocks)).toEqual([]);
    });
  });

  describe('onMemoriesCreate (paperwork)', () => {
    it.each([
      { clip: { modelName: MEMORY_MODEL }, isShown: false },
      { clip: { modelName: 'ViT-B-32__openai' }, isShown: true },
      { clip: { enabled: false, modelName: MEMORY_MODEL }, isShown: true },
    ])('should have a receipt on a card: $isShown, with $clip', async ({ clip, isShown }) => {
      const [, receipt] = setupThemes(mocks, { clip });
      mocks.memory.getEmbeddings.mockResolvedValue([{ assetId: receipt.id, embedding: '[1,0]' }]);
      mocks.machineLearning.encodeText.mockImplementation((text) =>
        Promise.resolve(text.includes('printed text') ? '[1,0]' : '[0,1]'),
      );

      await sut.onMemoriesCreate();

      const shown = mocks.memory.create.mock.calls.flatMap(([, assetIds]) => [...assetIds]);
      expect(shown.length).toBeGreaterThan(0);
      expect(shown.includes(receipt.id)).toBe(isShown);
    });
  });

  describe('onMemoriesCreate (appeal)', () => {
    it.each([
      { clip: { modelName: MEMORY_MODEL }, isShown: false },
      { clip: { modelName: 'ViT-B-32__openai' }, isShown: true },
    ])('should have a poor photo on a card about its day: $isShown, with $clip', async ({ clip, isShown }) => {
      const [, poor] = setupThemes(mocks, { clip });
      mocks.memory.getEmbeddings.mockResolvedValue([{ assetId: poor.id, embedding: '[1,0]' }]);
      mocks.machineLearning.encodeText.mockImplementation((text) =>
        Promise.resolve(text === 'a blurry photo' ? '[1,0]' : '[0,1]'),
      );

      await sut.onMemoriesCreate();

      // a theme keeps it, as it was matched to the subject
      const shown = mocks.memory.create.mock.calls
        .filter(([{ data }]) => (data as CollectionData).kind === 'on_this_day')
        .flatMap(([, assetIds]) => [...assetIds]);
      expect(shown.length).toBeGreaterThan(0);
      expect(shown.includes(poor.id)).toBe(isShown);
    });
  });

  describe('onMemoriesCreate (taste)', () => {
    it('should learn from what the user liked, and still make cards when that fails', async () => {
      const assets = setupThemes(mocks, { clip: { modelName: MEMORY_MODEL } });
      const start = assets[0].localDateTime.getTime();
      mocks.memory.getLibraryAssets.mockResolvedValue(
        assets.map((asset, index) => ({
          ...asset,
          localDateTime: new Date(start - Math.floor(index / 10) * 24 * 3600 * 1000 + (index % 10) * 3600 * 1000),
          software: index % 10 === 0 ? 'Adobe Lightroom 10.0.1 (Android)' : null,
        })),
      );
      mocks.machineLearning.encodeText.mockResolvedValue('[1,0]');
      let learning = 0;
      mocks.memory.getEmbeddings.mockImplementation((ids) => {
        if (ids.length > 500) {
          learning++;
          return Promise.reject(new Error('gone'));
        }
        return Promise.resolve(ids.map((assetId) => ({ assetId, embedding: '[0,1]' })));
      });

      await sut.onMemoriesCreate();

      expect(learning).toBe(1);
      expect(mocks.memory.create).toHaveBeenCalled();
    });
  });

  describe('search', () => {
    it('should search memories with assets', async () => {
      const [userId] = newUuids();

      const asset = AssetFactory.create();
      const memory1 = MemoryFactory.from({ ownerId: userId }).asset(asset).build();
      const memory2 = MemoryFactory.create({ ownerId: userId });
      mocks.memory.search.mockResolvedValue([getForMemory(memory1), getForMemory(memory2)]);
      mocks.memory.statistics.mockResolvedValue({ total: 2 });

      await expect(sut.search(factory.auth({ user: { id: userId } }), {})).resolves.toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: memory1.id,
            assets: expect.arrayContaining([expect.objectContaining({ id: asset.id })]),
          }),
        ]),
      );
      mocks.memory.search.mockResolvedValue([]);
      await expect(sut.search(factory.auth(), {})).resolves.toEqual([]);
    });

    it('should map empty result', async () => {
      mocks.memory.search.mockResolvedValue([]);
      await expect(sut.search(factory.auth(), {})).resolves.toEqual([]);
    });
  });

  describe('get', () => {
    it('should throw an error when no access', async () => {
      await expect(sut.get(factory.auth(), 'not-found')).rejects.toBeInstanceOf(BadRequestException);
    });

    it('should throw an error when the memory is not found', async () => {
      const [memoryId] = newUuids();

      mocks.access.memory.checkOwnerAccess.mockResolvedValue(new Set([memoryId]));
      mocks.memory.get.mockResolvedValue(void 0);

      await expect(sut.get(factory.auth(), memoryId)).rejects.toBeInstanceOf(BadRequestException);
    });

    it('should get a memory by id', async () => {
      const userId = newUuid();
      const memory = MemoryFactory.create({ ownerId: userId });

      mocks.memory.get.mockResolvedValue(getForMemory(memory));
      mocks.access.memory.checkOwnerAccess.mockResolvedValue(new Set([memory.id]));

      await expect(sut.get(factory.auth({ user: { id: userId } }), memory.id)).resolves.toMatchObject({
        id: memory.id,
      });

      expect(mocks.memory.get).toHaveBeenCalledWith(memory.id);
      expect(mocks.access.memory.checkOwnerAccess).toHaveBeenCalledWith(memory.ownerId, new Set([memory.id]));
    });
  });

  describe('create', () => {
    it('should skip assets the user does not have access to', async () => {
      const [assetId, userId] = newUuids();
      const memory = MemoryFactory.create({ ownerId: userId });

      mocks.memory.create.mockResolvedValue(getForMemory(memory));

      await expect(
        sut.create(factory.auth({ user: { id: userId } }), {
          type: MemoryType.OnThisDay,
          data: memory.data as OnThisDayData,
          memoryAt: memory.memoryAt,
          isSaved: memory.isSaved,
          assetIds: [assetId],
        }),
      ).resolves.toMatchObject({ assets: [] });

      expect(mocks.memory.create).toHaveBeenCalledWith(
        {
          type: memory.type,
          data: memory.data,
          ownerId: memory.ownerId,
          memoryAt: memory.memoryAt,
          isSaved: memory.isSaved,
        },
        new Set(),
      );
    });

    it('should create a memory', async () => {
      const [assetId, userId] = newUuids();
      const asset = AssetFactory.create({ id: assetId, ownerId: userId });
      const memory = MemoryFactory.from().asset(asset).build();

      mocks.access.asset.checkOwnerAccess.mockResolvedValue(new Set([asset.id]));
      mocks.memory.create.mockResolvedValue(getForMemory(memory));

      await expect(
        sut.create(factory.auth({ user: { id: userId } }), {
          type: MemoryType.OnThisDay,
          data: memory.data as OnThisDayData,
          assetIds: memory.assets.map((asset) => asset.id),
          memoryAt: memory.memoryAt,
        }),
      ).resolves.toBeDefined();

      expect(mocks.memory.create).toHaveBeenCalledWith(
        expect.objectContaining({ ownerId: userId }),
        new Set([assetId]),
      );
    });

    it('should create a memory without assets', async () => {
      const memory = MemoryFactory.create();

      mocks.memory.create.mockResolvedValue(getForMemory(memory));

      await expect(
        sut.create(factory.auth(), {
          type: MemoryType.OnThisDay,
          data: memory.data as OnThisDayData,
          memoryAt: memory.memoryAt,
        }),
      ).resolves.toBeDefined();
    });

    it('should tell the owner about the new memory', async () => {
      const auth = AuthFactory.create();
      const memory = MemoryFactory.create({ ownerId: auth.user.id });
      mocks.memory.create.mockResolvedValue(getForMemory(memory));

      await sut.create(auth, { type: MemoryType.OnThisDay, data: { year: 2020 }, memoryAt: memory.memoryAt });

      expectResourceEvents(mocks, { userIds: [auth.user.id], changed: [Resource.memories()] });
    });
  });

  describe('update', () => {
    it('should require access', async () => {
      await expect(sut.update(factory.auth(), 'not-found', { isSaved: true })).rejects.toBeInstanceOf(
        BadRequestException,
      );

      expect(mocks.memory.update).not.toHaveBeenCalled();
      expect(mocks.resource.send).not.toHaveBeenCalled();
    });

    it('should tell the owner about the changed memory', async () => {
      const auth = AuthFactory.create();
      const memory = MemoryFactory.create({ ownerId: auth.user.id });
      mocks.access.memory.checkOwnerAccess.mockResolvedValue(new Set([memory.id]));
      mocks.memory.update.mockResolvedValue(getForMemory(memory));

      await sut.update(auth, memory.id, { isSaved: true });

      expectResourceEvents(mocks, { userIds: [auth.user.id], changed: [Resource.memory(memory)] });
    });

    it('should update a memory', async () => {
      const memory = MemoryFactory.create();

      mocks.access.memory.checkOwnerAccess.mockResolvedValue(new Set([memory.id]));
      mocks.memory.update.mockResolvedValue(getForMemory(memory));

      await expect(sut.update(factory.auth(), memory.id, { isSaved: true })).resolves.toBeDefined();

      expect(mocks.memory.update).toHaveBeenCalledWith(memory.id, expect.objectContaining({ isSaved: true }));
    });
  });

  describe('remove', () => {
    it('should require access', async () => {
      await expect(sut.remove(factory.auth(), newUuid())).rejects.toBeInstanceOf(BadRequestException);

      expect(mocks.memory.delete).not.toHaveBeenCalled();
      expect(mocks.resource.send).not.toHaveBeenCalled();
    });

    it('should tell the owner about the deleted memory', async () => {
      const auth = AuthFactory.create();
      const memoryId = newUuid();
      mocks.access.memory.checkOwnerAccess.mockResolvedValue(new Set([memoryId]));
      mocks.memory.delete.mockResolvedValue();

      await sut.remove(auth, memoryId);
      expectResourceEvents(mocks, { userIds: [auth.user.id], deleted: [Resource.memory({ id: memoryId })] });
    });

    it('should delete a memory', async () => {
      const memoryId = newUuid();

      mocks.access.memory.checkOwnerAccess.mockResolvedValue(new Set([memoryId]));
      mocks.memory.delete.mockResolvedValue();

      await expect(sut.remove(factory.auth(), memoryId)).resolves.toBeUndefined();

      expect(mocks.memory.delete).toHaveBeenCalledWith(memoryId);
    });
  });

  describe('addAssets', () => {
    it('should require memory access', async () => {
      const [memoryId, assetId] = newUuids();

      await expect(sut.addAssets(factory.auth(), memoryId, { ids: [assetId] })).rejects.toBeInstanceOf(
        BadRequestException,
      );

      expect(mocks.memory.addAssetIds).not.toHaveBeenCalled();
      expect(mocks.resource.send).not.toHaveBeenCalled();
    });

    it('should require asset access', async () => {
      const assetId = newUuid();
      const memory = MemoryFactory.create();

      mocks.access.memory.checkOwnerAccess.mockResolvedValue(new Set([memory.id]));
      mocks.memory.get.mockResolvedValue(getForMemory(memory));
      mocks.memory.getAssetIds.mockResolvedValue(new Set());

      await expect(sut.addAssets(factory.auth(), memory.id, { ids: [assetId] })).resolves.toEqual([
        { error: 'no_permission', id: assetId, success: false },
      ]);

      expect(mocks.memory.addAssetIds).not.toHaveBeenCalled();
      expect(mocks.resource.send).not.toHaveBeenCalled();
    });

    it('should skip assets already in the memory', async () => {
      const asset = AssetFactory.create();
      const memory = MemoryFactory.from().asset(asset).build();

      mocks.access.memory.checkOwnerAccess.mockResolvedValue(new Set([memory.id]));
      mocks.memory.get.mockResolvedValue(getForMemory(memory));
      mocks.memory.getAssetIds.mockResolvedValue(new Set([asset.id]));

      await expect(sut.addAssets(factory.auth(), memory.id, { ids: [asset.id] })).resolves.toEqual([
        { error: 'duplicate', id: asset.id, success: false },
      ]);

      expect(mocks.memory.addAssetIds).not.toHaveBeenCalled();
      expect(mocks.resource.send).not.toHaveBeenCalled();
    });

    it('should add assets', async () => {
      const assetId = newUuid();
      const memory = MemoryFactory.create();

      mocks.access.memory.checkOwnerAccess.mockResolvedValue(new Set([memory.id]));
      mocks.access.asset.checkOwnerAccess.mockResolvedValue(new Set([assetId]));
      mocks.memory.get.mockResolvedValue(getForMemory(memory));
      mocks.memory.update.mockResolvedValue(getForMemory(memory));
      mocks.memory.getAssetIds.mockResolvedValue(new Set());
      mocks.memory.addAssetIds.mockResolvedValue();

      await expect(sut.addAssets(factory.auth(), memory.id, { ids: [assetId] })).resolves.toEqual([
        { id: assetId, success: true },
      ]);

      expect(mocks.memory.addAssetIds).toHaveBeenCalledWith(memory.id, [assetId]);
    });

    it('should tell the owner about the added assets', async () => {
      const auth = AuthFactory.create();
      const memory = MemoryFactory.create({ ownerId: auth.user.id });
      const asset = AssetFactory.create({ ownerId: auth.user.id });
      mocks.access.memory.checkOwnerAccess.mockResolvedValue(new Set([memory.id]));
      mocks.access.asset.checkOwnerAccess.mockResolvedValue(new Set([asset.id]));
      mocks.memory.update.mockResolvedValue(getForMemory(memory));
      mocks.memory.getAssetIds.mockResolvedValue(new Set());
      mocks.memory.addAssetIds.mockResolvedValue();

      await sut.addAssets(auth, memory.id, { ids: [asset.id] });

      expectResourceEvents(mocks, { userIds: [auth.user.id], changed: [Resource.memory(memory)] });
    });
  });

  describe('removeAssets', () => {
    it('should require memory access', async () => {
      await expect(sut.removeAssets(factory.auth(), 'not-found', { ids: ['asset1'] })).rejects.toBeInstanceOf(
        BadRequestException,
      );

      expect(mocks.memory.removeAssetIds).not.toHaveBeenCalled();
      expect(mocks.resource.send).not.toHaveBeenCalled();
    });

    it('should skip assets not in the memory', async () => {
      mocks.access.memory.checkOwnerAccess.mockResolvedValue(new Set(['memory1']));
      mocks.memory.getAssetIds.mockResolvedValue(new Set());

      await expect(sut.removeAssets(factory.auth(), 'memory1', { ids: ['not-found'] })).resolves.toEqual([
        { error: 'not_found', id: 'not-found', success: false },
      ]);

      expect(mocks.memory.removeAssetIds).not.toHaveBeenCalled();
      expect(mocks.resource.send).not.toHaveBeenCalled();
    });

    it('should remove assets', async () => {
      const memory = MemoryFactory.create();
      const asset = AssetFactory.create();

      mocks.access.memory.checkOwnerAccess.mockResolvedValue(new Set([memory.id]));
      mocks.access.asset.checkOwnerAccess.mockResolvedValue(new Set([asset.id]));
      mocks.memory.getAssetIds.mockResolvedValue(new Set([asset.id]));
      mocks.memory.removeAssetIds.mockResolvedValue();
      mocks.memory.update.mockResolvedValue(getForMemory(memory));

      await expect(sut.removeAssets(factory.auth(), memory.id, { ids: [asset.id] })).resolves.toEqual([
        { id: asset.id, success: true },
      ]);

      expect(mocks.memory.removeAssetIds).toHaveBeenCalledWith(memory.id, [asset.id]);
    });

    it('should tell the owner about the removed assets', async () => {
      const auth = AuthFactory.create();
      const memory = MemoryFactory.create({ ownerId: auth.user.id });
      const asset = AssetFactory.create({ ownerId: auth.user.id });
      mocks.access.memory.checkOwnerAccess.mockResolvedValue(new Set([memory.id]));
      mocks.access.asset.checkOwnerAccess.mockResolvedValue(new Set([asset.id]));
      mocks.memory.getAssetIds.mockResolvedValue(new Set([asset.id]));
      mocks.memory.removeAssetIds.mockResolvedValue();
      mocks.memory.update.mockResolvedValue(getForMemory(memory));

      await sut.removeAssets(auth, memory.id, { ids: [asset.id] });

      expectResourceEvents(mocks, { userIds: [auth.user.id], changed: [Resource.memory(memory)] });
    });
  });
});
