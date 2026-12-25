import { Kysely } from 'kysely';
import { AssetFileType, AssetMetadataKey, AssetType, AssetVisibility } from 'src/enum.js';
import { MAX_HIDDEN_FACE_DISTANCE, MIN_HIDDEN_PHOTOS } from 'src/memories/hidden-people.js';
import { LoggingRepository } from 'src/repositories/logging.repository.js';
import { MemoryRepository } from 'src/repositories/memory.repository.js';
import { DB } from 'src/schema/index.js';
import { BaseService } from 'src/services/base.service.js';
import { newMediumService } from 'test/medium.factory.js';
import { getKyselyDB } from 'test/utils.js';

let defaultDatabase: Kysely<DB>;

// eslint-disable-next-line unicorn/no-unnecessary-parameters
const setup = (db?: Kysely<DB>) => {
  const { ctx } = newMediumService(BaseService, {
    database: db || defaultDatabase,
    real: [],
    mock: [LoggingRepository],
  });
  return { ctx, sut: ctx.get(MemoryRepository) };
};

beforeAll(async () => {
  defaultDatabase = await getKyselyDB();
});

const newPersonAsset = async (
  ctx: ReturnType<typeof setup>['ctx'],
  { ownerId, personGroupId, localDateTime }: { ownerId: string; personGroupId: string; localDateTime: string },
) => {
  const { asset } = await ctx.newAsset({ ownerId, localDateTime });
  await Promise.all([
    ctx.newAssetFace({ assetId: asset.id, personGroupId }),
    ctx.newAssetFile({ assetId: asset.id, type: AssetFileType.Preview, path: `/preview/${asset.id}.jpg` }),
  ]);
  return asset;
};

const newBirthdayPerson = async (ctx: ReturnType<typeof setup>['ctx']) => {
  const { user } = await ctx.newUser();
  const { person } = await ctx.newPerson({ ownerId: user.id, name: 'Alice', birthDate: '1990-06-13' });
  return { user, person };
};

/** a unit vector at a cosine distance from the first axis */
const awayBy = (distance: number) => {
  const along = 1 - distance;
  return JSON.stringify([along, Math.sqrt(1 - along ** 2), ...Array.from({ length: 510 }, () => 0)]);
};

const newFace = async (
  ctx: ReturnType<typeof setup>['ctx'],
  { ownerId, personGroupId, distance }: { ownerId: string; personGroupId?: string; distance: number },
) => {
  const { asset } = await ctx.newAsset({ ownerId });
  const { assetFace } = await ctx.newAssetFace({ assetId: asset.id, personGroupId });
  await ctx.database
    .insertInto('face_search')
    .values({ faceId: assetFace.id, embedding: awayBy(distance) })
    .execute();
  return asset.id;
};

describe(MemoryRepository.name, () => {
  const birthDate = { year: 1990, month: 6, day: 13 };
  const until = { year: 2025, month: 6, day: 13 };

  describe('getLibraryAssets', () => {
    it('should say what wrote each file, and return it once whatever else is known about it', async () => {
      const { ctx, sut } = setup();
      const { user } = await ctx.newUser();
      const newPhoto = async () => {
        const { asset } = await ctx.newAsset({ ownerId: user.id });
        await ctx.newAssetFile({ assetId: asset.id, type: AssetFileType.Preview, path: `/preview/${asset.id}.jpg` });
        return asset;
      };
      const [edited, plain] = [await newPhoto(), await newPhoto()];
      await ctx.newMetadata({ assetId: edited.id, key: AssetMetadataKey.Software, value: { name: 'Snapseed' } });
      await ctx.newMetadata({ assetId: edited.id, key: AssetMetadataKey.MobileApp, value: {} });

      const rows = await sut.getLibraryAssets(user.id);

      expect(new Map(rows.map(({ id, software }) => [id, software]))).toEqual(
        new Map([
          [edited.id, 'Snapseed'],
          [plain.id, null],
        ]),
      );
      expect(rows).toHaveLength(2);
    });
  });

  describe('getPersonBirthdayYears', () => {
    it('should return the distinct years with assets on the birthday, newest first', async () => {
      const { ctx, sut } = setup();
      const { user, person } = await newBirthdayPerson(ctx);
      const args = { ownerId: user.id, personGroupId: person.personGroupId };
      await newPersonAsset(ctx, { ...args, localDateTime: '2020-06-13T10:00:00.000Z' });
      await newPersonAsset(ctx, { ...args, localDateTime: '2022-06-13T08:00:00.000Z' });
      await newPersonAsset(ctx, { ...args, localDateTime: '2022-06-13T09:00:00.000Z' });
      await newPersonAsset(ctx, { ...args, localDateTime: '2024-06-13T12:00:00.000Z' });

      const years = await sut.getPersonBirthdayYears(user.id, person.personGroupId, birthDate, until);

      expect(years).toEqual([2024, 2022, 2020]);
    });

    it('should ignore assets taken on other days', async () => {
      const { ctx, sut } = setup();
      const { user, person } = await newBirthdayPerson(ctx);
      await newPersonAsset(ctx, {
        ownerId: user.id,
        personGroupId: person.personGroupId,
        localDateTime: '2024-06-14T12:00:00.000Z',
      });

      const years = await sut.getPersonBirthdayYears(user.id, person.personGroupId, birthDate, until);

      expect(years).toEqual([]);
    });

    it('should ignore assets of other people', async () => {
      const { ctx, sut } = setup();
      const { user, person } = await newBirthdayPerson(ctx);
      const { person: otherPerson } = await ctx.newPerson({ ownerId: user.id, name: 'Bob' });
      await newPersonAsset(ctx, {
        ownerId: user.id,
        personGroupId: otherPerson.personGroupId,
        localDateTime: '2024-06-13T12:00:00.000Z',
      });

      const years = await sut.getPersonBirthdayYears(user.id, person.personGroupId, birthDate, until);

      expect(years).toEqual([]);
    });

    it('should ignore assets without a preview file', async () => {
      const { ctx, sut } = setup();
      const { user, person } = await newBirthdayPerson(ctx);
      const { asset } = await ctx.newAsset({ ownerId: user.id, localDateTime: '2024-06-13T12:00:00.000Z' });
      await ctx.newAssetFace({ assetId: asset.id, personGroupId: person.personGroupId });

      const years = await sut.getPersonBirthdayYears(user.id, person.personGroupId, birthDate, until);

      expect(years).toEqual([]);
    });

    it('should ignore trashed assets', async () => {
      const { ctx, sut } = setup();
      const { user, person } = await newBirthdayPerson(ctx);
      const asset = await newPersonAsset(ctx, {
        ownerId: user.id,
        personGroupId: person.personGroupId,
        localDateTime: '2024-06-13T12:00:00.000Z',
      });
      await ctx.softDeleteAsset(asset.id);

      const years = await sut.getPersonBirthdayYears(user.id, person.personGroupId, birthDate, until);

      expect(years).toEqual([]);
    });

    it('should ignore assets that are not timeline-visible', async () => {
      const { ctx, sut } = setup();
      const { user, person } = await newBirthdayPerson(ctx);
      const { asset } = await ctx.newAsset({
        ownerId: user.id,
        localDateTime: '2024-06-13T12:00:00.000Z',
        visibility: AssetVisibility.Archive,
      });
      await ctx.newAssetFace({ assetId: asset.id, personGroupId: person.personGroupId });
      await ctx.newAssetFile({ assetId: asset.id, type: AssetFileType.Preview, path: `/preview/${asset.id}.jpg` });

      const years = await sut.getPersonBirthdayYears(user.id, person.personGroupId, birthDate, until);

      expect(years).toEqual([]);
    });

    it('should ignore assets with a soft-deleted face', async () => {
      const { ctx, sut } = setup();
      const { user, person } = await newBirthdayPerson(ctx);
      const { asset } = await ctx.newAsset({ ownerId: user.id, localDateTime: '2024-06-13T12:00:00.000Z' });
      await ctx.newAssetFace({ assetId: asset.id, personGroupId: person.personGroupId, deletedAt: new Date() });
      await ctx.newAssetFile({ assetId: asset.id, type: AssetFileType.Preview, path: `/preview/${asset.id}.jpg` });

      const years = await sut.getPersonBirthdayYears(user.id, person.personGroupId, birthDate, until);

      expect(years).toEqual([]);
    });

    it('should ignore assets with an invisible face', async () => {
      const { ctx, sut } = setup();
      const { user, person } = await newBirthdayPerson(ctx);
      const { asset } = await ctx.newAsset({ ownerId: user.id, localDateTime: '2024-06-13T12:00:00.000Z' });
      await ctx.newAssetFace({ assetId: asset.id, personGroupId: person.personGroupId, isVisible: false });
      await ctx.newAssetFile({ assetId: asset.id, type: AssetFileType.Preview, path: `/preview/${asset.id}.jpg` });

      const years = await sut.getPersonBirthdayYears(user.id, person.personGroupId, birthDate, until);

      expect(years).toEqual([]);
    });

    it('should ignore assets taken before the person was born', async () => {
      const { ctx, sut } = setup();
      const { user, person } = await newBirthdayPerson(ctx);
      await newPersonAsset(ctx, {
        ownerId: user.id,
        personGroupId: person.personGroupId,
        localDateTime: '1985-06-13T12:00:00.000Z',
      });

      const years = await sut.getPersonBirthdayYears(user.id, person.personGroupId, birthDate, until);

      expect(years).toEqual([]);
    });

    it('should include assets taken on the day of birth', async () => {
      const { ctx, sut } = setup();
      const { user, person } = await newBirthdayPerson(ctx);
      await newPersonAsset(ctx, {
        ownerId: user.id,
        personGroupId: person.personGroupId,
        localDateTime: '1990-06-13T12:00:00.000Z',
      });

      const years = await sut.getPersonBirthdayYears(user.id, person.personGroupId, birthDate, until);

      expect(years).toEqual([1990]);
    });

    it('should ignore assets taken on or after the until date', async () => {
      const { ctx, sut } = setup();
      const { user, person } = await newBirthdayPerson(ctx);
      const args = { ownerId: user.id, personGroupId: person.personGroupId };
      await newPersonAsset(ctx, { ...args, localDateTime: '2024-06-13T12:00:00.000Z' });
      await newPersonAsset(ctx, { ...args, localDateTime: '2025-06-13T12:00:00.000Z' });

      const years = await sut.getPersonBirthdayYears(user.id, person.personGroupId, birthDate, until);

      expect(years).toEqual([2024]);
    });
  });

  describe('getPersonAssetsByDate', () => {
    it('should return the newest assets of the given date, newest first, up to the limit', async () => {
      const { ctx, sut } = setup();
      const { user, person } = await newBirthdayPerson(ctx);
      const args = { ownerId: user.id, personGroupId: person.personGroupId };
      await newPersonAsset(ctx, { ...args, localDateTime: '2024-06-13T01:00:00.000Z' });
      const nextNewest2024 = await newPersonAsset(ctx, { ...args, localDateTime: '2024-06-13T02:00:00.000Z' });
      const newest2024 = await newPersonAsset(ctx, { ...args, localDateTime: '2024-06-13T03:00:00.000Z' });
      await newPersonAsset(ctx, { ...args, localDateTime: '2023-06-13T01:00:00.000Z' });

      const assets = await sut.getPersonAssetsByDate(
        user.id,
        person.personGroupId,
        { year: 2024, month: 6, day: 13 },
        2,
      );

      expect(assets.map(({ id }) => id)).toEqual([newest2024.id, nextNewest2024.id]);
    });

    it('should return the single newest asset when the limit is 1', async () => {
      const { ctx, sut } = setup();
      const { user, person } = await newBirthdayPerson(ctx);
      const args = { ownerId: user.id, personGroupId: person.personGroupId };
      await newPersonAsset(ctx, { ...args, localDateTime: '2024-06-13T01:00:00.000Z' });
      const newest2024 = await newPersonAsset(ctx, { ...args, localDateTime: '2024-06-13T02:00:00.000Z' });

      const assets = await sut.getPersonAssetsByDate(
        user.id,
        person.personGroupId,
        { year: 2024, month: 6, day: 13 },
        1,
      );

      expect(assets.map(({ id }) => id)).toEqual([newest2024.id]);
    });
  });

  describe('getHiddenSightings', () => {
    const options = { minPhotos: MIN_HIDDEN_PHOTOS, maxDistance: MAX_HIDDEN_FACE_DISTANCE };
    const near = MAX_HIDDEN_FACE_DISTANCE - 0.05;

    const newLibrary = async (photos: number) => {
      const { ctx, sut } = setup();
      const { user } = await ctx.newUser();
      const ownerId = user.id;
      const newPerson = async (name: string, isHidden = false) => {
        const { person } = await ctx.newPerson({ ownerId, name, isHidden });
        return person.personGroupId;
      };
      const [hidden, named, unnamed] = [await newPerson('Carol', true), await newPerson('Alice'), await newPerson('')];
      const theirs: string[] = [];
      for (let index = 0; index < photos; index++) {
        theirs.push(await newFace(ctx, { ownerId, personGroupId: hidden, distance: 0 }));
      }
      const others = {
        unmatched: await newFace(ctx, { ownerId, distance: near }),
        unnamed: await newFace(ctx, { ownerId, personGroupId: unnamed, distance: near }),
        named: await newFace(ctx, { ownerId, personGroupId: named, distance: 0 }),
        far: await newFace(ctx, { ownerId, distance: MAX_HIDDEN_FACE_DISTANCE + 0.05 }),
      };
      const rows = await sut.getHiddenSightings(ownerId, options);
      return { theirs, others, found: rows.map(({ assetId }) => assetId).sort() };
    };

    it('should add faces close to theirs, unless they belong to a named person', async () => {
      const { theirs, others, found } = await newLibrary(MIN_HIDDEN_PHOTOS);

      expect(found).toEqual([...theirs, others.unmatched, others.unnamed].sort());
    });

    it('should go only by matched faces for someone in few photos', async () => {
      const { theirs, found } = await newLibrary(MIN_HIDDEN_PHOTOS - 1);

      expect(found).toEqual(theirs.sort());
    });
  });

  it('should say what took a sighting, and find it all the same without a camera', async () => {
    const { ctx, sut } = setup();
    const { user } = await ctx.newUser();
    const { person } = await ctx.newPerson({ ownerId: user.id, name: 'Carol', isHidden: true });
    const newSighting = () => newFace(ctx, { ownerId: user.id, personGroupId: person.personGroupId, distance: 0 });
    const [taken, saved] = [await newSighting(), await newSighting()];
    await ctx.newExif({ assetId: taken, make: 'Google' });

    const rows = await sut.getHiddenSightings(user.id, { minPhotos: 10, maxDistance: MAX_HIDDEN_FACE_DISTANCE });

    expect(new Map(rows.map(({ assetId, make, type }) => [assetId, { make, type }]))).toEqual(
      new Map([
        [taken, { make: 'Google', type: AssetType.Image }],
        [saved, { make: null, type: AssetType.Image }],
      ]),
    );
  });

  describe('getCloserTo', () => {
    it('should find the pictures closer to some texts than to others, and those without an embedding yet', async () => {
      const { ctx, sut } = setup();
      const { user } = await ctx.newUser();
      const newPicture = async (distance?: number) => {
        const { asset } = await ctx.newAsset({ ownerId: user.id });
        if (distance !== undefined) {
          await ctx.database
            .insertInto('smart_search')
            .values({ assetId: asset.id, embedding: awayBy(distance) })
            .execute();
        }
        return asset.id;
      };
      const [close, far, unknown] = [await newPicture(0.1), await newPicture(0.9), await newPicture()];

      const rows = await sut.getCloserTo([close, far, unknown], { to: [awayBy(0)], than: [awayBy(1)], margin: 0 });

      expect(rows.map(({ id }) => id).sort()).toEqual([close, unknown].sort());
    });
  });
});
