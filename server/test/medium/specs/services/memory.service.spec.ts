import { Kysely } from 'kysely';
import { DateTime, Settings } from 'luxon';
import { BulkIdErrorReason } from 'src/dtos/asset-ids.response.dto.js';
import { AssetFileType, AssetOrderWithRandom, AssetType, AssetVisibility, MemoryType } from 'src/enum.js';
import { AccessRepository } from 'src/repositories/access.repository.js';
import { AlbumUserRepository } from 'src/repositories/album-user.repository.js';
import { AlbumRepository } from 'src/repositories/album.repository.js';
import { AssetRepository } from 'src/repositories/asset.repository.js';
import { ConfigRepository } from 'src/repositories/config.repository.js';
import { DatabaseRepository } from 'src/repositories/database.repository.js';
import { LoggingRepository } from 'src/repositories/logging.repository.js';
import { MemoryRepository } from 'src/repositories/memory.repository.js';
import { PartnerRepository } from 'src/repositories/partner.repository.js';
import { PersonRepository } from 'src/repositories/person.repository.js';
import { ResourceRepository } from 'src/repositories/resource.repository.js';
import { SearchRepository } from 'src/repositories/search.repository.js';
import { StackRepository } from 'src/repositories/stack.repository.js';
import { SystemMetadataRepository } from 'src/repositories/system-metadata.repository.js';
import { UserRepository } from 'src/repositories/user.repository.js';
import { Resource } from 'src/resource-paths.js';
import { DB } from 'src/schema/index.js';
import { MemoryService } from 'src/services/memory.service.js';
import type { CollectionData } from 'src/types.js';
import { memoryDay } from 'test/factories/memory-context.factory.js';
import { places } from 'test/factories/memory-photo.factory.js';
import { newMediumService } from 'test/medium.factory.js';
import { factory } from 'test/small.factory.js';
import { getKyselyDB } from 'test/utils.js';

let defaultDatabase: Kysely<DB>;

// eslint-disable-next-line unicorn/no-unnecessary-parameters
const setup = (db?: Kysely<DB>) => {
  const context = newMediumService(MemoryService, {
    database: db || defaultDatabase,
    real: [
      AccessRepository,
      AlbumRepository,
      AlbumUserRepository,
      AssetRepository,
      ConfigRepository,
      DatabaseRepository,
      MemoryRepository,
      UserRepository,
      SystemMetadataRepository,
      UserRepository,
      PartnerRepository,
      PersonRepository,
      SearchRepository,
      StackRepository,
    ],
    mock: [LoggingRepository, ResourceRepository],
  });
  return context;
};

const newCameraAsset = async (
  ctx: ReturnType<typeof setup>['ctx'],
  asset: Parameters<typeof ctx.newAsset>[0],
  exif: Partial<Parameters<typeof ctx.newExif>[0]> = {},
) => {
  const { asset: created } = await ctx.newAsset(asset);
  await Promise.all([
    ctx.newExif({ assetId: created.id, make: 'Canon', ...exif }),
    ctx
      .get(AssetRepository)
      .upsertFiles([{ assetId: created.id, type: AssetFileType.Preview, path: '/path/to/preview.jpg' }]),
  ]);
  return created;
};

const unitVector = (index: number) => JSON.stringify(Array.from({ length: 512 }, (_, i) => (i === index ? 1 : 0)));

const vector = (values: number[]) => JSON.stringify(Array.from({ length: 512 }, (_, index) => values[index] ?? 0));

/** Hourly photos from 09:00 for a number of days, `perDay` each. */
const newCameraAssets = async (
  ctx: ReturnType<typeof setup>['ctx'],
  {
    ownerId,
    from,
    days,
    perDay,
    isFavorite,
  }: { ownerId: string; from: string; days: number; perDay: number; isFavorite?: boolean },
  exif: Partial<Parameters<typeof ctx.newExif>[0]> = {},
) => {
  const assets = [];
  for (let day = 0; day < days; day++) {
    for (let index = 0; index < perDay; index++) {
      const localDateTime = memoryDay(from)
        .plus({ days: day, hours: 9 + index })
        .toISO();
      assets.push(
        await newCameraAsset(ctx, { ownerId, isFavorite, localDateTime, fileCreatedAt: localDateTime }, exif),
      );
    }
  }
  return assets;
};

/** Lives in Oslo, spent a day in Porto in 2019 and is back there on 10 June 2025. */
const newReturn = async (ctx: ReturnType<typeof setup>['ctx']) => {
  const { user } = await ctx.newUser();
  for (let week = 0; week < 20; week++) {
    const localDateTime = memoryDay('2025-01-01').plus({ weeks: week, hours: 12 }).toISO();
    await newCameraAsset(ctx, { ownerId: user.id, localDateTime }, places.oslo);
  }
  const earlier = await newCameraAssets(
    ctx,
    { ownerId: user.id, from: '2019-08-03', days: 1, perDay: 4 },
    places.porto,
  );
  await newCameraAssets(ctx, { ownerId: user.id, from: '2025-06-10', days: 1, perDay: 1 }, places.porto);
  return { user, earlier };
};

const collections = (ctx: ReturnType<typeof setup>['ctx'], ownerId: string) =>
  ctx.get(MemoryRepository).search(ownerId, { type: MemoryType.Collection, order: AssetOrderWithRandom.Asc });

const kinds = async (ctx: ReturnType<typeof setup>['ctx'], ownerId: string) => {
  const cards = await collections(ctx, ownerId);
  return cards.map(({ data }) => data.kind);
};

/** Lives in Oslo, with days in Porto still to upload. */
const newTraveller = async (ctx: ReturnType<typeof setup>['ctx']) => {
  const { user } = await ctx.newUser();
  for (let week = 0; week < 20; week++) {
    const localDateTime = memoryDay('2019-03-01').plus({ weeks: week, hours: 12 }).toISO();
    await newCameraAsset(ctx, { ownerId: user.id, localDateTime }, places.oslo);
  }
  const upload = (from: string, days: number) =>
    newCameraAssets(ctx, { ownerId: user.id, from, days, perDay: 8 }, places.porto);
  return { user, upload };
};

const create = async (ctx: ReturnType<typeof setup>['ctx']) => {
  const { user } = await ctx.newUser();
  const { memory } = await ctx.newMemory({ ownerId: user.id });
  const { asset } = await ctx.newAsset({ ownerId: user.id });

  return { memory, asset, user };
};

const newPersonAsset = async (
  ctx: ReturnType<typeof setup>['ctx'],
  {
    ownerId,
    personGroupId,
    localDateTime = '2024-06-13T12:00:00.000Z',
  }: { ownerId: string; personGroupId: string; localDateTime?: string },
) => {
  const assetRepo = ctx.get(AssetRepository);
  const { asset } = await ctx.newAsset({ ownerId, localDateTime });
  await Promise.all([
    ctx.newExif({ assetId: asset.id, make: 'Canon' }),
    ctx.newJobStatus({ assetId: asset.id }),
    ctx.newAssetFace({ assetId: asset.id, personGroupId }),
    assetRepo.upsertFiles([
      { assetId: asset.id, type: AssetFileType.Preview, path: '/path/to/preview.jpg' },
      { assetId: asset.id, type: AssetFileType.Thumbnail, path: '/path/to/thumbnail.jpg' },
    ]),
  ]);
  return asset;
};

/** A user with enough of 2025 for a recap. */
const newYear = async (ctx: ReturnType<typeof setup>['ctx']) => {
  const { user } = await ctx.newUser();
  for (let week = 0; week < 16; week++) {
    const localDateTime = memoryDay('2025-08-01').plus({ weeks: week, hours: 12 }).toISO();
    await newCameraAsset(ctx, { ownerId: user.id, localDateTime }, places.oslo);
  }
  const newFavorite = (day: string) =>
    newCameraAsset(ctx, { ownerId: user.id, isFavorite: true, localDateTime: `${day}T12:00:00.000Z` });
  return { user, newFavorite };
};

const recaps = async (ctx: ReturnType<typeof setup>['ctx'], userId: string) => {
  const cards = await collections(ctx, userId);
  return cards.filter(({ data }) => data.kind === 'year_recap');
};

const runOn = async (sut: MemoryService, day: string) => {
  vi.setSystemTime(memoryDay(day).toJSDate());
  await sut.onMemoriesCreate();
};

const titles = async (ctx: ReturnType<typeof setup>['ctx'], ownerId: string) => {
  const cards = await collections(ctx, ownerId);
  return cards.map(({ data }) => (data as CollectionData).title);
};

/** a user called Robin Berg, with a hundred photos of each group of people over four years */
const newPeople = async (ctx: ReturnType<typeof setup>['ctx']) => {
  const { user } = await ctx.newUser({ name: 'Robin Berg' });
  const newGroup = async (overrides: { name: string; isHidden?: boolean }) => {
    const { person } = await ctx.newPerson({ ownerId: user.id, ...overrides });
    return person.personGroupId;
  };
  const robin = await newGroup({ name: 'Robin' });
  const alice = await newGroup({ name: 'Alice' });
  const hidden = await newGroup({ name: 'Carol', isHidden: true });
  const unnamed = await newGroup({ name: '' });
  for (const [index, people] of [[robin, alice], [alice], [hidden], [unnamed]].entries()) {
    for (let photo = 0; photo < 100; photo++) {
      const localDateTime = memoryDay(`${2019 + (photo % 4)}-01-01`)
        // no photo of anyone else is from around one of the hidden person
        .plus({ days: Math.floor(photo / 4) * 4 + (people.includes(hidden) ? 150 : index), hours: 12 })
        .toISO();
      const { id: assetId } = await newCameraAsset(ctx, { ownerId: user.id, localDateTime });
      await Promise.all(people.map((personGroupId) => ctx.newAssetFace({ assetId, personGroupId })));
    }
  }
  return user;
};

describe(MemoryService.name, () => {
  describe('get', () => {
    it('should return the memory', async () => {
      const { sut, ctx } = setup();
      const { memory, user } = await create(ctx);
      const auth = factory.auth({ user });

      await expect(sut.get(auth, memory.id)).resolves.toEqual(expect.objectContaining({ id: memory.id }));
    });

    it('should not return a memory of another user', async () => {
      const { sut, ctx } = setup();
      const { memory } = await create(ctx);
      const { user: otherUser } = await ctx.newUser();
      const otherAuth = factory.auth({ user: otherUser });

      await expect(sut.get(otherAuth, memory.id)).rejects.toThrow('Not found or no memory.read access');
    });
  });

  describe('update', () => {
    it('should update the memory', async () => {
      const { sut, ctx } = setup();
      const { memory, user } = await create(ctx);
      const auth = factory.auth({ user });

      await expect(sut.get(auth, memory.id)).resolves.toEqual(expect.objectContaining({ isSaved: false }));
      await expect(sut.update(auth, memory.id, { isSaved: true })).resolves.toEqual(
        expect.objectContaining({ id: memory.id, isSaved: true }),
      );
    });

    it('should not update a memory of another user', async () => {
      const { sut, ctx } = setup();
      const { memory } = await create(ctx);
      const { user: otherUser } = await ctx.newUser();
      const otherAuth = factory.auth({ user: otherUser });

      await expect(sut.update(otherAuth, memory.id, { isSaved: true })).rejects.toThrow(
        'Not found or no memory.update access',
      );
    });
  });

  describe('remove', () => {
    it('should remove the memory', async () => {
      const { sut, ctx } = setup();
      const { memory, user } = await create(ctx);
      const auth = factory.auth({ user });

      await expect(sut.remove(auth, memory.id)).resolves.toBeUndefined();
      await expect(sut.get(auth, memory.id)).rejects.toThrow('Not found or no memory.read access');
    });

    it('should not remove a memory of another user', async () => {
      const { sut, ctx } = setup();
      const { memory, user } = await create(ctx);
      const auth = factory.auth({ user });
      const { user: otherUser } = await ctx.newUser();
      const otherAuth = factory.auth({ user: otherUser });

      await expect(sut.remove(otherAuth, memory.id)).rejects.toThrow('Not found or no memory.delete access');
      await expect(sut.get(auth, memory.id)).resolves.toEqual(expect.objectContaining({ id: memory.id }));
    });
  });

  describe('addAssets', () => {
    it('should add assets to the memory', async () => {
      const { sut, ctx } = setup();
      const { memory, asset, user } = await create(ctx);
      const auth = factory.auth({ user });

      await expect(sut.addAssets(auth, memory.id, { ids: [asset.id] })).resolves.toEqual([
        { id: asset.id, success: true },
      ]);
    });

    it('should require access to the asset', async () => {
      const { sut, ctx } = setup();
      const { memory, user } = await create(ctx);
      const auth = factory.auth({ user });
      const { user: other } = await ctx.newUser();
      const { asset: otherAsset } = await ctx.newAsset({ ownerId: other.id });

      await expect(sut.addAssets(auth, memory.id, { ids: [otherAsset.id] })).resolves.toEqual([
        { id: otherAsset.id, success: false, error: BulkIdErrorReason.NO_PERMISSION },
      ]);
    });

    it('should not add assets to a memory of another user', async () => {
      const { sut, ctx } = setup();
      const { memory, asset } = await create(ctx);
      const { user: otherUser } = await ctx.newUser();
      const otherAuth = factory.auth({ user: otherUser });

      await expect(sut.addAssets(otherAuth, memory.id, { ids: [asset.id] })).rejects.toThrow(
        'Not found or no memory.read access',
      );
    });
  });

  describe('removeAssets', () => {
    it('should remove assets from the memory', async () => {
      const { sut, ctx } = setup();
      const { memory, asset, user } = await create(ctx);
      const auth = factory.auth({ user });
      await ctx.newMemoryAsset({ memoryId: memory.id, assetId: asset.id });

      await expect(sut.removeAssets(auth, memory.id, { ids: [asset.id] })).resolves.toEqual([
        { id: asset.id, success: true },
      ]);
    });

    it('should only remove assets that are in the memory', async () => {
      const { sut, ctx } = setup();
      const { memory, asset, user } = await create(ctx);
      const auth = factory.auth({ user });

      await expect(sut.removeAssets(auth, memory.id, { ids: [asset.id] })).resolves.toEqual([
        { id: asset.id, success: false, error: BulkIdErrorReason.NOT_FOUND },
      ]);
    });

    it('should not remove assets from a memory of another user', async () => {
      const { sut, ctx } = setup();
      const { memory, asset } = await create(ctx);
      const { user: otherUser } = await ctx.newUser();
      const otherAuth = factory.auth({ user: otherUser });
      await ctx.newMemoryAsset({ memoryId: memory.id, assetId: asset.id });

      await expect(sut.removeAssets(otherAuth, memory.id, { ids: [asset.id] })).rejects.toThrow(
        'Not found or no memory.update access',
      );
    });
  });

  beforeEach(async () => {
    defaultDatabase = await getKyselyDB();
  });

  afterEach(async () => {
    await defaultDatabase.destroy();
  });

  describe('create', () => {
    it('should create a new memory', async () => {
      const { sut, ctx } = setup();
      const { user } = await ctx.newUser();
      const auth = factory.auth({ user });
      const dto = {
        type: MemoryType.OnThisDay as const,
        data: { year: 2021 },
        memoryAt: new Date(2021),
      };

      await expect(sut.create(auth, dto)).resolves.toEqual({
        id: expect.any(String),
        type: dto.type,
        data: dto.data,
        createdAt: expect.any(Date),
        updatedAt: expect.any(Date),
        isSaved: false,
        memoryAt: dto.memoryAt,
        ownerId: user.id,
        assets: [],
      });
    });

    it('should create a new memory (with assets)', async () => {
      const { sut, ctx } = setup();
      const { user } = await ctx.newUser();
      const { asset: asset1 } = await ctx.newAsset({ ownerId: user.id });
      const { asset: asset2 } = await ctx.newAsset({ ownerId: user.id });
      const auth = factory.auth({ user });
      const dto = {
        type: MemoryType.OnThisDay as const,
        data: { year: 2021 },
        memoryAt: new Date(2021),
        assetIds: [asset1.id, asset2.id],
      };

      await expect(sut.create(auth, dto)).resolves.toEqual(
        expect.objectContaining({
          id: expect.any(String),
          assets: [expect.objectContaining({ id: asset1.id }), expect.objectContaining({ id: asset2.id })],
        }),
      );
    });

    it('should create a new birthday memory', async () => {
      const { sut, ctx } = setup();
      const { user } = await ctx.newUser();
      const { person } = await ctx.newPerson({ ownerId: user.id, name: 'Alice' });
      const auth = factory.auth({ user });
      const dto = {
        type: MemoryType.Birthday as const,
        data: { personId: person.personGroupId, personName: 'Alice', year: 1990 },
        memoryAt: new Date(2025, 5, 13),
      };

      await expect(sut.create(auth, dto)).resolves.toEqual(
        expect.objectContaining({
          id: expect.any(String),
          type: MemoryType.Birthday,
          data: dto.data,
        }),
      );
    });

    it('should create a new memory and ignore assets the user does not have access to', async () => {
      const { sut, ctx } = setup();
      const { user: user1 } = await ctx.newUser();
      const { user: user2 } = await ctx.newUser();
      const { asset: asset1 } = await ctx.newAsset({ ownerId: user1.id });
      const { asset: asset2 } = await ctx.newAsset({ ownerId: user2.id });
      const auth = factory.auth({ user: user1 });
      const dto = {
        type: MemoryType.OnThisDay as const,
        data: { year: 2021 },
        memoryAt: new Date(2021),
        assetIds: [asset1.id, asset2.id],
      };

      await expect(sut.create(auth, dto)).resolves.toEqual(
        expect.objectContaining({
          id: expect.any(String),
          assets: [expect.objectContaining({ id: asset1.id })],
        }),
      );
    });

    it('should not link a partner asset', async () => {
      const { sut, ctx } = setup();
      const { user: owner } = await ctx.newUser();
      const { user: partner } = await ctx.newUser();
      await ctx.newPartner({ sharedById: partner.id, sharedWithId: owner.id, inTimeline: true });
      const { asset } = await ctx.newAsset({ ownerId: partner.id });
      const auth = factory.auth({ user: owner });
      const dto = {
        type: MemoryType.OnThisDay,
        data: { year: 2021 },
        memoryAt: new Date(2021),
        assetIds: [asset.id],
      };

      await expect(sut.create(auth, dto)).resolves.toEqual(expect.objectContaining({ assets: [] }));
    });
  });

  describe('addAssets', () => {
    it('should not link a partner asset', async () => {
      const { sut, ctx } = setup();
      const { user: owner } = await ctx.newUser();
      const { user: partner } = await ctx.newUser();
      await ctx.newPartner({ sharedById: partner.id, sharedWithId: owner.id, inTimeline: true });
      const { asset } = await ctx.newAsset({ ownerId: partner.id });
      const auth = factory.auth({ user: owner });
      const memory = await sut.create(auth, {
        type: MemoryType.OnThisDay,
        data: { year: 2021 },
        memoryAt: new Date(2021),
      });

      await expect(sut.addAssets(auth, memory.id, { ids: [asset.id] })).resolves.toEqual([
        { id: asset.id, success: false, error: BulkIdErrorReason.NO_PERMISSION },
      ]);
    });
  });

  describe('onMemoryCreate', () => {
    it('should work on an empty database', async () => {
      const { sut } = setup();
      await expect(sut.onMemoriesCreate()).resolves.not.toThrow();
    });

    it('should create a card for a past year, showing on that day only', async () => {
      const { sut, ctx } = setup();
      const { user } = await ctx.newUser();
      const assets = await newCameraAssets(
        ctx,
        { ownerId: user.id, from: '2019-02-25', days: 1, perDay: 4, isFavorite: true },
        places.oslo,
      );

      vi.setSystemTime(memoryDay('2025-02-25').toJSDate());
      await sut.onMemoriesCreate();

      const [card, ...others] = await collections(ctx, user.id);
      expect(others).toEqual([]);
      expect(card).toEqual(
        expect.objectContaining({
          type: MemoryType.Collection,
          data: {
            kind: 'on_this_day',
            title: 'A day in Oslo',
            subtitle: '25 February 2019',
            rank: expect.any(Number),
            coverAssetId: expect.toBeOneOf(assets.map(({ id }) => id)),
            year: 2019,
          },
          memoryAt: memoryDay('2019-02-25').toJSDate(),
          showAt: memoryDay('2025-02-25').toJSDate(),
          hideAt: memoryDay('2025-02-25').endOf('day').toJSDate(),
        }),
      );
      expect(card.assets.map(({ id }) => id)).toEqual(assets.map(({ id }) => id));
    });

    it('should go by the day where a photo was taken, not the UTC day', async () => {
      const { sut, ctx } = setup();
      const { user } = await ctx.newUser();
      for (const minute of ['00', '15', '30', '45']) {
        await newCameraAsset(ctx, {
          ownerId: user.id,
          isFavorite: true,
          localDateTime: `2019-02-25T08:${minute}:00.000Z`,
          fileCreatedAt: `2019-02-24T21:${minute}:00.000Z`,
        });
      }

      vi.setSystemTime(memoryDay('2025-02-22').toJSDate());
      await sut.onMemoriesCreate();

      expect(await collections(ctx, user.id)).toEqual([
        expect.objectContaining({ showAt: memoryDay('2025-02-25').toJSDate() }),
      ]);
    });

    it('should show one photo for a stack', async () => {
      const { sut, ctx } = setup();
      const { user } = await ctx.newUser();
      const at = (hour: number) => ({
        ownerId: user.id,
        localDateTime: memoryDay('2019-02-25').set({ hour }).toISO()!,
      });
      const shown = await newCameraAsset(ctx, at(9));
      const raw = await newCameraAsset(ctx, { ...at(12), isFavorite: true });
      await ctx.newStack({ ownerId: user.id }, [shown.id, raw.id]);
      const others = await Promise.all([13, 14, 15].map((hour) => newCameraAsset(ctx, at(hour))));

      vi.setSystemTime(memoryDay('2025-02-25').toJSDate());
      await sut.onMemoriesCreate();

      const cards = await collections(ctx, user.id);
      expect(cards.map(({ assets }) => assets.map(({ id }) => id).toSorted())).toEqual([
        [shown, ...others].map(({ id }) => id).toSorted(),
      ]);
    });

    it('should show a trip once, in place of a card for each of its days', async () => {
      const { sut, ctx } = setup();
      const { user } = await ctx.newUser();
      for (let week = 0; week < 20; week++) {
        const localDateTime = memoryDay('2019-03-01').plus({ weeks: week, hours: 12 }).toISO();
        await newCameraAsset(ctx, { ownerId: user.id, localDateTime }, places.oslo);
      }
      await newCameraAssets(ctx, { ownerId: user.id, from: '2019-06-08', days: 5, perDay: 4 }, places.porto);

      for (const day of ['2025-06-07', '2025-06-08', '2025-06-09', '2025-06-10']) {
        vi.setSystemTime(memoryDay(day).toJSDate());
        await sut.onMemoriesCreate();
      }

      const cards = await collections(ctx, user.id);
      expect(cards.map(({ data }) => data.kind)).toEqual(['trip']);
      expect(cards[0]).toEqual(
        expect.objectContaining({
          showAt: memoryDay('2025-06-08').toJSDate(),
          hideAt: memoryDay('2025-06-10').endOf('day').toJSDate(),
        }),
      );
    });

    describe('when the rest of a trip is uploaded later', () => {
      it('should put the trip in place of the cards for its days, and tell open clients', async () => {
        const { sut, ctx } = setup();
        const { user, upload } = await newTraveller(ctx);
        await upload('2019-06-10', 1);
        await runOn(sut, '2025-06-10');
        const [early] = await collections(ctx, user.id);
        expect(early.data).toEqual(expect.objectContaining({ kind: 'on_this_day' }));
        await upload('2019-06-11', 1);

        await runOn(sut, '2025-06-11');

        expect(await kinds(ctx, user.id)).toEqual(['trip']);
        expect(ctx.getMock(ResourceRepository).send).toHaveBeenCalledWith({
          userIds: [user.id],
          deleted: [Resource.memory({ id: early.id })],
        });
      });

      it('should keep a card for one of its days that the user saved', async () => {
        const { sut, ctx } = setup();
        const { user, upload } = await newTraveller(ctx);
        await upload('2019-06-10', 1);
        await runOn(sut, '2025-06-10');
        const [early] = await collections(ctx, user.id);
        await sut.update(factory.auth({ user }), early.id, { isSaved: true });
        await upload('2019-06-11', 1);

        await runOn(sut, '2025-06-11');

        const cards = await collections(ctx, user.id);
        expect(cards.map(({ id }) => id)).toContain(early.id);
      });

      it('should not make the trip again when an earlier day is added', async () => {
        const { sut, ctx } = setup();
        const { user, upload } = await newTraveller(ctx);
        await upload('2019-06-10', 3);
        await runOn(sut, '2025-06-09');
        expect(await kinds(ctx, user.id)).toEqual(['trip']);
        await upload('2019-06-09', 1);

        await runOn(sut, '2025-06-10');

        const cards = await kinds(ctx, user.id);
        expect(cards.filter((kind) => kind === 'trip')).toHaveLength(1);
      });
    });

    it('should end a random pick early when the dated card about its photos is due', async () => {
      const { sut, ctx } = setup();
      const { user, upload } = await newTraveller(ctx);
      const assets = await upload('2019-06-14', 2);
      const { memory } = await ctx.newMemory({
        ownerId: user.id,
        type: MemoryType.Collection,
        data: { kind: 'looking_back', rank: 5.5, year: 2019 } as never,
        showAt: memoryDay('2025-06-10').toJSDate(),
        hideAt: memoryDay('2025-06-16').endOf('day').toJSDate(),
      });
      await Promise.all(assets.map(({ id }) => ctx.newMemoryAsset({ memoryId: memory.id, assetId: id })));

      await runOn(sut, '2025-06-11');

      const cards = await collections(ctx, user.id);
      expect(cards.map(({ data, showAt, hideAt }) => [data.kind, showAt, hideAt])).toEqual([
        ['looking_back', memory.showAt, memoryDay('2025-06-13').endOf('day').toJSDate()],
        ['trip', memoryDay('2025-06-14').toJSDate(), memoryDay('2025-06-16').endOf('day').toJSDate()],
      ]);
    });

    it('should not bring back a card that was deleted', async () => {
      const { sut, ctx } = setup();
      const { user } = await ctx.newUser();
      await newCameraAssets(ctx, { ownerId: user.id, from: '2019-02-25', days: 1, perDay: 4, isFavorite: true });
      vi.setSystemTime(memoryDay('2025-02-25').toJSDate());
      await sut.onMemoriesCreate();
      const [card] = await collections(ctx, user.id);
      await sut.remove(factory.auth({ user }), card.id);

      await sut.onMemoriesCreate();

      expect(await collections(ctx, user.id)).toEqual([]);
    });

    it('should pick up photos that arrive after the first run for a day', async () => {
      const { sut, ctx } = setup();
      const { user } = await ctx.newUser();
      vi.setSystemTime(memoryDay('2025-02-25').toJSDate());
      await sut.onMemoriesCreate();
      await newCameraAssets(ctx, { ownerId: user.id, from: '2019-02-25', days: 1, perDay: 4, isFavorite: true });

      await sut.onMemoriesCreate();

      expect(await collections(ctx, user.id)).toHaveLength(1);
    });

    it('should drop photos that look alike', async () => {
      const { sut, ctx } = setup();
      const { user } = await ctx.newUser();
      const assets = await newCameraAssets(ctx, {
        ownerId: user.id,
        from: '2019-02-25',
        days: 1,
        perDay: 5,
        isFavorite: true,
      });
      for (const [index, { id }] of assets.entries()) {
        await defaultDatabase
          .insertInto('smart_search')
          .values({ assetId: id, embedding: unitVector(index === 4 ? 0 : index) })
          .execute();
      }

      vi.setSystemTime(memoryDay('2025-02-25').toJSDate());
      await sut.onMemoriesCreate();

      const cards = await collections(ctx, user.id);
      expect(cards.map(({ assets }) => assets.length)).toEqual([4]);
    });
  });

  describe('onMemoryCreate (events)', () => {
    it('should name a card after an album of the user, but not after one shared with them', async () => {
      const { sut, ctx } = setup();
      const { user } = await ctx.newUser();
      const { user: friend } = await ctx.newUser();
      const mine = await newCameraAssets(ctx, {
        ownerId: user.id,
        from: '2019-02-25',
        days: 1,
        perDay: 12,
        isFavorite: true,
      });
      const theirs = await newCameraAssets(ctx, { ownerId: friend.id, from: '2019-02-25', days: 1, perDay: 12 });
      const assetIds = [...mine, ...theirs].map(({ id }) => id);
      const { result: album } = await ctx.newAlbum({ ownerId: friend.id, albumName: 'Lantern Fair 2019' }, assetIds);
      await ctx.newAlbumUser({ albumId: album.id, userId: user.id });

      await runOn(sut, '2025-02-25');

      expect(await titles(ctx, friend.id)).toEqual(['Lantern Fair']);
      const [card] = await collections(ctx, friend.id);
      expect(card.assets.map(({ id }) => id).sort()).toEqual(theirs.map(({ id }) => id).sort());
      const [other, ...rest] = await collections(ctx, user.id);
      expect(other.data).toEqual(expect.objectContaining({ kind: 'on_this_day' }));
      expect(rest).toEqual([]);
    });

    it('should rename the cards already made when an album is made later', async () => {
      const { sut, ctx } = setup();
      const { user } = await ctx.newUser();
      const assets = await newCameraAssets(ctx, {
        ownerId: user.id,
        from: '2019-02-25',
        days: 2,
        perDay: 6,
        isFavorite: true,
      });
      await runOn(sut, '2025-02-25');
      const before = await collections(ctx, user.id);
      expect(before.map(({ data }) => data.kind)).toEqual(['on_this_day', 'on_this_day']);

      await ctx.newAlbum(
        { ownerId: user.id, albumName: 'Lantern Fair' },
        assets.map(({ id }) => id),
      );
      await runOn(sut, '2025-02-26');
      await runOn(sut, '2025-02-27');

      const after = await collections(ctx, user.id);
      expect(vi.mocked(ctx.getMock(ResourceRepository).send).mock.calls).toEqual(
        before.map(({ id }) => [{ userIds: [user.id], changed: [Resource.memory({ id })] }]),
      );
      expect(after.map(({ id }) => id)).toEqual(before.map(({ id }) => id));
      expect(after.map(({ data }) => data)).toEqual(
        ['25 February 2019', '26 February 2019'].map((subtitle, index) => ({
          ...before[index].data,
          title: 'Lantern Fair',
          subtitle,
        })),
      );
    });

    it('should rename a trip, and leave a deleted card deleted', async () => {
      const { sut, ctx } = setup();
      const { user } = await ctx.newUser();
      for (let week = 0; week < 20; week++) {
        const localDateTime = memoryDay('2019-03-01').plus({ weeks: week, hours: 12 }).toISO();
        await newCameraAsset(ctx, { ownerId: user.id, localDateTime }, places.oslo);
      }
      const newStay = (from: string) =>
        newCameraAssets(ctx, { ownerId: user.id, from, days: 4, perDay: 5 }, places.porto);
      const stays = [await newStay('2019-05-20'), await newStay('2019-05-28')];
      await runOn(sut, '2025-05-19');
      await runOn(sut, '2025-05-26');
      const [, second] = await collections(ctx, user.id);
      await sut.remove(factory.auth({ user }), second.id);

      for (const [index, stay] of stays.entries()) {
        await ctx.newAlbum(
          { ownerId: user.id, albumName: ['Lantern Fair', 'Kite Fair'][index] },
          stay.slice(5).map(({ id }) => id),
        );
      }
      await runOn(sut, '2025-05-21');
      await runOn(sut, '2025-05-28');

      expect(await titles(ctx, user.id)).toEqual(['Lantern Fair']);
    });

    it("should keep New Year's Eve together across midnight, wherever it was", async () => {
      const { sut, ctx } = setup();
      const { user } = await ctx.newUser();
      const eves = [];
      for (const [year, utcHour] of [
        [2021, 11],
        [2022, 13],
        [2023, 30],
      ]) {
        const evening = memoryDay(`${year}-12-31`);
        for (const hours of [21, 24.2]) {
          const { id } = await newCameraAsset(ctx, {
            ownerId: user.id,
            localDateTime: evening.plus({ hours }).toISO(),
            fileCreatedAt: evening.plus({ hours: utcHour + hours - 21 }).toISO(),
          });
          eves.push(id);
        }
      }

      await runOn(sut, '2024-12-29');

      const cards = await collections(ctx, user.id);
      const card = cards.find(({ data }) => data.kind === 'annual')!;
      expect(card.assets.map(({ id }) => id).sort()).toEqual(eves.sort());
      expect(card.showAt).toEqual(memoryDay('2024-12-30').toJSDate());
      expect(card.hideAt).toEqual(memoryDay('2025-01-01').endOf('day').toJSDate());
    });
  });

  describe('themes', () => {
    const search = { embedding: vector([1]), confusers: [vector([0, 1]), vector([0, 0, 1])], margin: 0.1, limit: 10 };

    const newEmbedded = async (
      ctx: ReturnType<typeof setup>['ctx'],
      asset: Parameters<typeof ctx.newAsset>[0],
      values: number[],
    ) => {
      const { asset: created } = await ctx.newAsset(asset);
      await ctx.get(SearchRepository).upsert(created.id, vector(values));
      return created.id;
    };

    it('should match photos that beat every confuser by the margin, closest first', async () => {
      const { ctx } = setup();
      const { user } = await ctx.newUser();
      const { user: other } = await ctx.newUser();
      const ownerId = user.id;
      const good = await newEmbedded(ctx, { ownerId }, [0.8, 0.6]);
      const best = await newEmbedded(ctx, { ownerId }, [1]);
      await newEmbedded(ctx, { ownerId }, [0.72, 0.694]);
      await newEmbedded(ctx, { ownerId }, [0.6, 0, 0.8]);
      await newEmbedded(ctx, { ownerId, type: AssetType.Video }, [1]);
      await newEmbedded(ctx, { ownerId, visibility: AssetVisibility.Locked }, [1]);
      await newEmbedded(ctx, { ownerId, deletedAt: new Date() }, [1]);
      await newEmbedded(ctx, { ownerId: other.id }, [1]);
      await ctx.newAsset({ ownerId });

      const matches = await ctx.get(MemoryRepository).getThemeMatches(ownerId, search);

      expect(matches.map(({ assetId }) => assetId)).toEqual([best, good]);
    });

    it('should judge only the closest photos', async () => {
      const { ctx } = setup();
      const { user } = await ctx.newUser();
      const ownerId = user.id;
      await newEmbedded(ctx, { ownerId }, [0.71, 0.704]);
      await newEmbedded(ctx, { ownerId }, [0.5, 0, 0, 0.866]);

      const repository = ctx.get(MemoryRepository);

      await expect(repository.getThemeMatches(ownerId, { ...search, limit: 1 })).resolves.toHaveLength(0);
      await expect(repository.getThemeMatches(ownerId, { ...search, limit: 2 })).resolves.toHaveLength(1);
    });
  });

  it('should take a card off show when a face on it is found to be of someone hidden', async () => {
    const { sut, ctx } = setup();
    const { user } = await ctx.newUser();
    const { person } = await ctx.newPerson({ ownerId: user.id, name: 'Carol', isHidden: true });
    const asset = await newCameraAsset(ctx, { ownerId: user.id, localDateTime: '2019-06-10T12:00:00.000Z' });
    const data = { kind: 'theme', title: 'Snow days', coverAssetId: asset.id };
    const { memory } = await ctx.newMemory({ ownerId: user.id, type: MemoryType.Collection, data });
    await ctx.newMemoryAsset({ memoryId: memory.id, assetId: asset.id });
    await ctx.newAssetFace({ assetId: asset.id, personGroupId: person.personGroupId });

    await runOn(sut, '2025-01-10');

    await expect(collections(ctx, user.id)).resolves.toEqual([]);
    expect(ctx.getMock(ResourceRepository).send).toHaveBeenCalledWith({
      userIds: [user.id],
      changed: [],
      deleted: [Resource.memory({ id: memory.id })],
    });
  });

  describe('people cards', () => {
    it('should be made from the account name, and never for hidden or unnamed people', async () => {
      const { sut, ctx } = setup();
      const user = await newPeople(ctx);

      await runOn(sut, '2025-06-10');
      await runOn(sut, '2025-06-20');

      // which of their cards come first depends on the user's id
      const made = await titles(ctx, user.id);
      expect(made).toContainEqual(expect.stringMatching(/^You /));
      expect(made).toContainEqual(expect.stringContaining('Alice'));
      expect(made.filter((title) => title.includes('Carol'))).toEqual([]);
    });

    it('should add nothing when the job runs again', async () => {
      const { sut, ctx } = setup();
      const user = await newPeople(ctx);
      await runOn(sut, '2025-06-10');
      const once = await collections(ctx, user.id);
      expect(once.length).toBeGreaterThan(0);

      await runOn(sut, '2025-06-10');

      expect(await collections(ctx, user.id)).toEqual(once);
    });

    it('should count as seen, so that the app does not announce them', async () => {
      const { sut, ctx } = setup();
      const user = await newPeople(ctx);

      await runOn(sut, '2025-06-10');

      const cards = await collections(ctx, user.id);
      expect(cards.length).toBeGreaterThan(0);
      expect(cards.map(({ seenAt }) => seenAt)).not.toContain(null);
    });

    it('should not be used up on days that have gone, while dated cards catch up', async () => {
      const { sut, ctx } = setup();
      const user = await newPeople(ctx);
      await newCameraAssets(ctx, { ownerId: user.id, from: '2018-06-08', days: 1, perDay: 4, isFavorite: true });

      await runOn(sut, '2025-06-10');

      const cards = await collections(ctx, user.id);
      const starts = Map.groupBy(cards, ({ data }) => data.kind === 'on_this_day');
      expect(starts.get(true)!.map(({ showAt }) => showAt)).toContainEqual(memoryDay('2025-06-08').toJSDate());
      const picks = starts.get(false)!.map(({ showAt }) => showAt!.getTime());
      expect(Math.min(...picks)).toBe(memoryDay('2025-06-10').toMillis());
    });
  });

  describe('onMemoryBackHere', () => {
    it('should show the earlier visit once, however often it runs and whatever is uploaded later', async () => {
      const { sut, ctx } = setup();
      const { user, earlier } = await newReturn(ctx);
      vi.setSystemTime(memoryDay('2025-06-10').set({ hour: 13 }).toJSDate());

      await sut.onMemoryBackHere({ ownerId: user.id });

      const [card, ...others] = await collections(ctx, user.id);
      expect(others).toEqual([]);
      expect(card).toEqual(
        expect.objectContaining({
          data: expect.objectContaining({ kind: 'back_here' }),
          showAt: memoryDay('2025-06-09').toJSDate(),
          hideAt: memoryDay('2025-06-12').endOf('day').toJSDate(),
        }),
      );
      expect(card.assets.map(({ id }) => id)).toEqual(earlier.map(({ id }) => id));

      await sut.onMemoryBackHere({ ownerId: user.id });
      await sut.onMemoriesCreate();
      await newCameraAssets(ctx, { ownerId: user.id, from: '2025-06-08', days: 6, perDay: 1 }, places.porto);
      await newCameraAssets(ctx, { ownerId: user.id, from: '2021-08-03', days: 1, perDay: 4 }, places.porto);
      for (const day of ['2025-06-10', '2025-06-11', '2025-06-13', '2025-06-15']) {
        vi.setSystemTime(memoryDay(day).set({ hour: 20 }).toJSDate());
        await sut.onMemoryBackHere({ ownerId: user.id });
        await sut.onMemoriesCreate();
      }

      const cards = await collections(ctx, user.id);
      expect(cards.map(({ id }) => id)).toEqual([card.id]);
    });

    it('should be made by the nightly job when the upload job missed it, only for the current day', async () => {
      const { sut, ctx } = setup();
      const { user } = await newReturn(ctx);

      vi.setSystemTime(memoryDay('2025-06-12').toJSDate());
      await sut.onMemoriesCreate();

      expect(await collections(ctx, user.id)).toEqual([
        expect.objectContaining({ showAt: memoryDay('2025-06-11').toJSDate() }),
      ]);
    });

    it('should leave other kinds and other users alone', async () => {
      const { sut, ctx } = setup();
      const { user } = await newReturn(ctx);
      const { user: other } = await newReturn(ctx);
      await newCameraAssets(
        ctx,
        { ownerId: user.id, from: '2020-06-10', days: 1, perDay: 4, isFavorite: true },
        places.oslo,
      );
      vi.setSystemTime(memoryDay('2025-06-10').set({ hour: 13 }).toJSDate());

      await sut.onMemoryBackHere({ ownerId: user.id });

      const cards = await collections(ctx, user.id);
      expect(cards.map(({ data }) => data.kind)).toEqual(['back_here']);
      expect(await collections(ctx, other.id)).toEqual([]);
    });
  });

  describe('onMemoryCreate (recap)', () => {
    afterEach(() => {
      Settings.defaultZone = 'system';
    });

    it.each(['UTC+10', 'UTC', 'UTC-8'])(
      'should be made once, at midnight on its first day, by a server at %s',
      async (zone) => {
        Settings.defaultZone = zone;
        const { sut, ctx } = setup();
        const { user, newFavorite } = await newYear(ctx);
        const christmas = await newFavorite('2025-12-25');
        const midnight = DateTime.fromISO('2025-12-24T00:00', { zone });
        const runOn = async (days: number) => {
          vi.setSystemTime(midnight.plus({ days }).toJSDate());
          await sut.onMemoriesCreate();
        };

        await runOn(0);
        await runOn(1);
        const boxingDay = await newFavorite('2025-12-26');
        await runOn(2);
        await expect(recaps(ctx, user.id)).resolves.toEqual([]);

        await runOn(3);
        const made = await recaps(ctx, user.id);
        expect(made).toEqual([
          expect.objectContaining({
            showAt: memoryDay('2025-12-27').toJSDate(),
            hideAt: memoryDay('2026-01-05').endOf('day').toJSDate(),
          }),
        ]);
        expect(made[0].assets.map(({ id }) => id)).toEqual(expect.arrayContaining([christmas.id, boxingDay.id]));

        await newFavorite('2025-12-24');
        for (const days of [4, 5, 6, 7, 8]) {
          await runOn(days);
        }
        await expect(recaps(ctx, user.id)).resolves.toEqual(made);
      },
    );

    it('should be made by a later run when its first ones were missed', async () => {
      Settings.defaultZone = 'UTC+10';
      const { sut, ctx } = setup();
      const { user, newFavorite } = await newYear(ctx);
      const late = await newFavorite('2025-12-28');

      vi.setSystemTime(DateTime.fromISO('2025-12-30T00:00', { zone: 'UTC+10' }).toJSDate());
      await sut.onMemoriesCreate();

      const [card] = await recaps(ctx, user.id);
      expect(card.showAt).toEqual(memoryDay('2025-12-27').toJSDate());
      expect(card.assets.map(({ id }) => id)).not.toContain(late.id);
    });
  });

  describe('onMemoryCreate (birthday)', () => {
    it('should create a memory for the 3 days leading up to a birthday', async () => {
      const { sut, ctx } = setup();
      const memoryRepo = ctx.get(MemoryRepository);
      const now = DateTime.fromObject({ year: 2025, month: 6, day: 10 }, { zone: 'utc' }) as DateTime<true>;
      const birthday = DateTime.fromObject({ year: 2025, month: 6, day: 13 }, { zone: 'utc' }) as DateTime<true>;
      const { user } = await ctx.newUser();
      const { person } = await ctx.newPerson({ ownerId: user.id, name: 'Alice', birthDate: '1990-06-13' });
      const asset = await newPersonAsset(ctx, { ownerId: user.id, personGroupId: person.personGroupId });

      vi.setSystemTime(now.toJSDate());
      await sut.onMemoriesCreate();

      const memories = await memoryRepo.search(user.id, { type: MemoryType.Birthday });
      expect(memories.length).toBe(1);
      expect(memories[0]).toEqual(
        expect.objectContaining({
          id: expect.any(String),
          ownerId: user.id,
          type: 'birthday',
          data: { personId: person.personGroupId, personName: 'Alice', year: 1990 },
          memoryAt: birthday.startOf('day').toJSDate(),
          showAt: birthday.minus({ days: 3 }).startOf('day').toJSDate(),
          hideAt: birthday.endOf('day').toJSDate(),
          assets: [expect.objectContaining({ id: asset.id })],
        }),
      );
    });

    it('should create a memory on the birthday itself', async () => {
      const { sut, ctx } = setup();
      const memoryRepo = ctx.get(MemoryRepository);
      const now = DateTime.fromObject({ year: 2025, month: 6, day: 13 }, { zone: 'utc' }) as DateTime<true>;
      const { user } = await ctx.newUser();
      const { person } = await ctx.newPerson({ ownerId: user.id, name: 'Alice', birthDate: '1990-06-13' });
      await newPersonAsset(ctx, { ownerId: user.id, personGroupId: person.personGroupId });

      vi.setSystemTime(now.toJSDate());
      await sut.onMemoriesCreate();

      const memories = await memoryRepo.search(user.id, { type: MemoryType.Birthday });
      expect(memories.length).toBe(1);
      expect(memories[0]).toEqual(
        expect.objectContaining({
          showAt: now.minus({ days: 3 }).startOf('day').toJSDate(),
          hideAt: now.endOf('day').toJSDate(),
        }),
      );
    });

    it('should not create a birthday memory twice for the same birthday', async () => {
      const { sut, ctx } = setup();
      const memoryRepo = ctx.get(MemoryRepository);
      const now = DateTime.fromObject({ year: 2025, month: 6, day: 10 }, { zone: 'utc' }) as DateTime<true>;
      const { user } = await ctx.newUser();
      const { person } = await ctx.newPerson({ ownerId: user.id, name: 'Alice', birthDate: '1990-06-13' });
      await newPersonAsset(ctx, { ownerId: user.id, personGroupId: person.personGroupId });

      vi.setSystemTime(now.toJSDate());
      await sut.onMemoriesCreate();
      await sut.onMemoriesCreate();

      const memories = await memoryRepo.search(user.id, { type: MemoryType.Birthday });
      expect(memories.length).toBe(1);
    });

    it('should not create a birthday memory for a hidden person', async () => {
      const { sut, ctx } = setup();
      const memoryRepo = ctx.get(MemoryRepository);
      const now = DateTime.fromObject({ year: 2025, month: 6, day: 10 }, { zone: 'utc' }) as DateTime<true>;
      const { user } = await ctx.newUser();
      const { person } = await ctx.newPerson({
        ownerId: user.id,
        name: 'Alice',
        birthDate: '1990-06-13',
        isHidden: true,
      });
      await newPersonAsset(ctx, { ownerId: user.id, personGroupId: person.personGroupId });

      vi.setSystemTime(now.toJSDate());
      await sut.onMemoriesCreate();

      const memories = await memoryRepo.search(user.id, { type: MemoryType.Birthday });
      expect(memories.length).toBe(0);
    });

    it('should not create a birthday memory for an unnamed person', async () => {
      const { sut, ctx } = setup();
      const memoryRepo = ctx.get(MemoryRepository);
      const now = DateTime.fromObject({ year: 2025, month: 6, day: 10 }, { zone: 'utc' }) as DateTime<true>;
      const { user } = await ctx.newUser();
      const { person } = await ctx.newPerson({ ownerId: user.id, name: '', birthDate: '1990-06-13' });
      await newPersonAsset(ctx, { ownerId: user.id, personGroupId: person.personGroupId });

      vi.setSystemTime(now.toJSDate());
      await sut.onMemoriesCreate();

      const memories = await memoryRepo.search(user.id, { type: MemoryType.Birthday });
      expect(memories.length).toBe(0);
    });

    it('should only include assets taken on the birthday itself', async () => {
      const { sut, ctx } = setup();
      const memoryRepo = ctx.get(MemoryRepository);
      const now = DateTime.fromObject({ year: 2025, month: 6, day: 10 }, { zone: 'utc' }) as DateTime<true>;
      const { user } = await ctx.newUser();
      const { person } = await ctx.newPerson({ ownerId: user.id, name: 'Alice', birthDate: '1990-06-13' });
      const onBirthday = await newPersonAsset(ctx, {
        ownerId: user.id,
        personGroupId: person.personGroupId,
        localDateTime: '2024-06-13T12:00:00.000Z',
      });
      await newPersonAsset(ctx, {
        ownerId: user.id,
        personGroupId: person.personGroupId,
        localDateTime: '2024-06-12T12:00:00.000Z',
      });

      vi.setSystemTime(now.toJSDate());
      await sut.onMemoriesCreate();

      const memories = await memoryRepo.search(user.id, { type: MemoryType.Birthday });
      expect(memories.length).toBe(1);
      expect(memories[0].assets.map(({ id }) => id)).toEqual([onBirthday.id]);
    });

    it('should not create a birthday memory for a person without any assets', async () => {
      const { sut, ctx } = setup();
      const memoryRepo = ctx.get(MemoryRepository);
      const now = DateTime.fromObject({ year: 2025, month: 6, day: 10 }, { zone: 'utc' }) as DateTime<true>;
      const { user } = await ctx.newUser();
      await ctx.newPerson({ ownerId: user.id, name: 'Alice', birthDate: '1990-06-13' });

      vi.setSystemTime(now.toJSDate());
      await sut.onMemoriesCreate();

      const memories = await memoryRepo.search(user.id, { type: MemoryType.Birthday });
      expect(memories.length).toBe(0);
    });

    it('should include at most 5 assets from a single year, newest first', async () => {
      const { sut, ctx } = setup();
      const memoryRepo = ctx.get(MemoryRepository);
      const now = DateTime.fromObject({ year: 2025, month: 6, day: 10 }, { zone: 'utc' }) as DateTime<true>;
      const { user } = await ctx.newUser();
      const { person } = await ctx.newPerson({ ownerId: user.id, name: 'Alice', birthDate: '1990-06-13' });

      const assetIds: string[] = [];
      for (let hour = 1; hour <= 7; hour++) {
        const asset = await newPersonAsset(ctx, {
          ownerId: user.id,
          personGroupId: person.personGroupId,
          localDateTime: `2024-06-13T${hour.toString().padStart(2, '0')}:00:00.000Z`,
        });
        assetIds.push(asset.id);
      }

      vi.setSystemTime(now.toJSDate());
      await sut.onMemoriesCreate();

      const memories = await memoryRepo.search(user.id, { type: MemoryType.Birthday });
      expect(memories.length).toBe(1);
      const memoryAssetIds = memories[0].assets.map(({ id }) => id).sort();
      expect(memoryAssetIds).toEqual(assetIds.slice(-5).sort());
    });

    it('should split the asset budget evenly across years, keeping the newest assets of each year', async () => {
      const { sut, ctx } = setup();
      const memoryRepo = ctx.get(MemoryRepository);
      const now = DateTime.fromObject({ year: 2025, month: 6, day: 10 }, { zone: 'utc' }) as DateTime<true>;
      const { user } = await ctx.newUser();
      const { person } = await ctx.newPerson({ ownerId: user.id, name: 'Alice', birthDate: '1990-06-13' });

      const assetIdsByYear: Record<number, string[]> = {};
      for (let year = 2019; year <= 2024; year++) {
        assetIdsByYear[year] = [];
        for (let hour = 1; hour <= 5; hour++) {
          const asset = await newPersonAsset(ctx, {
            ownerId: user.id,
            personGroupId: person.personGroupId,
            localDateTime: `${year}-06-13T${hour.toString().padStart(2, '0')}:00:00.000Z`,
          });
          assetIdsByYear[year].push(asset.id);
        }
      }

      vi.setSystemTime(now.toJSDate());
      await sut.onMemoriesCreate();

      const memories = await memoryRepo.search(user.id, { type: MemoryType.Birthday });
      expect(memories.length).toBe(1);
      // 6 birthdays share the budget of 25 assets, so each birthday includes its 4 newest assets
      expect(memories[0].assets.length).toBe(24);
      const memoryAssetIds = new Set(memories[0].assets.map(({ id }) => id));
      for (let year = 2019; year <= 2024; year++) {
        const [oldest, ...newest] = assetIdsByYear[year];
        for (const assetId of newest) {
          expect(memoryAssetIds.has(assetId)).toBe(true);
        }
        expect(memoryAssetIds.has(oldest)).toBe(false);
      }
    });

    it('should include one asset from each of 25 random birthdays when there are more than 25', async () => {
      const { sut, ctx } = setup();
      const memoryRepo = ctx.get(MemoryRepository);
      const now = DateTime.fromObject({ year: 2025, month: 6, day: 10 }, { zone: 'utc' }) as DateTime<true>;
      const { user } = await ctx.newUser();
      const { person } = await ctx.newPerson({ ownerId: user.id, name: 'Alice', birthDate: '1990-06-13' });

      for (let year = 1997; year <= 2024; year++) {
        await newPersonAsset(ctx, {
          ownerId: user.id,
          personGroupId: person.personGroupId,
          localDateTime: `${year}-06-13T12:00:00.000Z`,
        });
        await newPersonAsset(ctx, {
          ownerId: user.id,
          personGroupId: person.personGroupId,
          localDateTime: `${year}-06-13T08:00:00.000Z`,
        });
      }

      vi.setSystemTime(now.toJSDate());
      await sut.onMemoriesCreate();

      const memories = await memoryRepo.search(user.id, { type: MemoryType.Birthday });
      expect(memories.length).toBe(1);
      // 28 birthdays exist, so 25 of them are sampled with one asset each
      expect(memories[0].assets.length).toBe(25);
      const years = new Set(memories[0].assets.map(({ localDateTime }) => new Date(localDateTime).getUTCFullYear()));
      expect(years.size).toBe(25);
    });

    it('should celebrate a leap-day birthday on February 28th in non-leap years', async () => {
      const { sut, ctx } = setup();
      const memoryRepo = ctx.get(MemoryRepository);
      const now = DateTime.fromObject({ year: 2025, month: 2, day: 25 }, { zone: 'utc' }) as DateTime<true>;
      const { user } = await ctx.newUser();
      const { person } = await ctx.newPerson({ ownerId: user.id, name: 'Alice', birthDate: '1992-02-29' });
      await newPersonAsset(ctx, {
        ownerId: user.id,
        personGroupId: person.personGroupId,
        localDateTime: '2024-02-29T12:00:00.000Z',
      });

      vi.setSystemTime(now.toJSDate());
      await sut.onMemoriesCreate();

      const memories = await memoryRepo.search(user.id, { type: MemoryType.Birthday });
      expect(memories.length).toBe(1);
      expect(memories[0]).toEqual(
        expect.objectContaining({
          data: { personId: person.personGroupId, personName: 'Alice', year: 1992 },
          memoryAt: DateTime.fromObject({ year: 2025, month: 2, day: 28 }, { zone: 'utc' }).toJSDate(),
        }),
      );
    });

    it('should not create a birthday memory when the birthday is more than 3 days away', async () => {
      const { sut, ctx } = setup();
      const memoryRepo = ctx.get(MemoryRepository);
      const now = DateTime.fromObject({ year: 2025, month: 6, day: 10 }, { zone: 'utc' }) as DateTime<true>;
      const { user } = await ctx.newUser();
      const { person } = await ctx.newPerson({ ownerId: user.id, name: 'Alice', birthDate: '1990-06-20' });
      await newPersonAsset(ctx, {
        ownerId: user.id,
        personGroupId: person.personGroupId,
        localDateTime: '2024-06-20T12:00:00.000Z',
      });

      vi.setSystemTime(now.toJSDate());
      await sut.onMemoriesCreate();

      const memories = await memoryRepo.search(user.id, { type: MemoryType.Birthday });
      expect(memories.length).toBe(0);
    });
  });

  describe('onMemoriesCleanup', () => {
    it('should run without error', async () => {
      const { sut } = setup();
      await expect(sut.onMemoriesCleanup()).resolves.not.toThrow();
    });
  });
});
