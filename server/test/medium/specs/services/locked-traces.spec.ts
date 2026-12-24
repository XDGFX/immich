import { Kysely } from 'kysely';
import { randomBytes } from 'node:crypto';
import { AssetVisibility, JobName, SharedLinkType } from 'src/enum.js';
import { AccessRepository } from 'src/repositories/access.repository.js';
import { AlbumRepository } from 'src/repositories/album.repository.js';
import { AssetRepository } from 'src/repositories/asset.repository.js';
import { EventRepository } from 'src/repositories/event.repository.js';
import { JobRepository } from 'src/repositories/job.repository.js';
import { LoggingRepository } from 'src/repositories/logging.repository.js';
import { PersonRepository } from 'src/repositories/person.repository.js';
import { ResourceRepository } from 'src/repositories/resource.repository.js';
import { SharedLinkAssetRepository } from 'src/repositories/shared-link-asset.repository.js';
import { SharedLinkRepository } from 'src/repositories/shared-link.repository.js';
import { StackRepository } from 'src/repositories/stack.repository.js';
import { StorageRepository } from 'src/repositories/storage.repository.js';
import { UserRepository } from 'src/repositories/user.repository.js';
import { WebsocketRepository } from 'src/repositories/websocket.repository.js';
import { DB } from 'src/schema/index.js';
import { AssetService } from 'src/services/asset.service.js';
import { PersonService } from 'src/services/person.service.js';
import { SharedLinkService } from 'src/services/shared-link.service.js';
import { newMediumService } from 'test/medium.factory.js';
import { factory } from 'test/small.factory.js';
import { getKyselyDB } from 'test/utils.js';

let database: Kysely<DB>;

const setupLock = () => {
  const { sut, ctx } = newMediumService(AssetService, {
    database,
    real: [
      AccessRepository,
      AlbumRepository,
      AssetRepository,
      SharedLinkAssetRepository,
      SharedLinkRepository,
      StackRepository,
      UserRepository,
    ],
    mock: [EventRepository, JobRepository, LoggingRepository, ResourceRepository, WebsocketRepository],
  });
  ctx.getMock(EventRepository).emit.mockResolvedValue();
  ctx.getMock(WebsocketRepository).clientSend.mockReturnValue();
  return { sut, ctx };
};

const setupPeople = () => {
  const { sut, ctx } = newMediumService(PersonService, {
    database,
    real: [AssetRepository, PersonRepository, UserRepository],
    mock: [JobRepository, LoggingRepository, ResourceRepository, StorageRepository],
  });
  ctx.getMock(JobRepository).queueAll.mockResolvedValue();
  ctx.getMock(StorageRepository).unlink.mockResolvedValue();
  return { sut, ctx };
};

type Context = ReturnType<typeof setupLock>['ctx'];

const visibilityOf = (id: string) =>
  database.selectFrom('asset').select('visibility').where('id', '=', id).executeTakeFirstOrThrow();

const newLink = (ctx: Context, userId: string, assetIds: string[]) =>
  ctx.get(SharedLinkRepository).create({
    allowUpload: false,
    key: randomBytes(16),
    type: SharedLinkType.Individual,
    userId,
    assetIds,
  });

const linkedAssets = (sharedLinkId: string) =>
  database.selectFrom('shared_link_asset').select('assetId').where('sharedLinkId', '=', sharedLinkId).execute();

beforeAll(async () => {
  database = await getKyselyDB();
});

const newCover = async (ctx: ReturnType<typeof setupPeople>['ctx'], thumbnailPath: string) => {
  const { user } = await ctx.newUser();
  const { asset } = await ctx.newAsset({ ownerId: user.id });
  const { person } = await ctx.newPerson({ ownerId: user.id, thumbnailPath });
  const { assetFace } = await ctx.newAssetFace({ assetId: asset.id, personGroupId: person.personGroupId });
  const id = { ownerId: user.id, personGroupId: person.personGroupId };
  await ctx.get(PersonRepository).update({ ...id, faceAssetId: assetFace.id });
  return { asset, id };
};

describe('what a locked asset leaves behind', () => {
  describe.each(['update', 'updateAll'] as const)('%s', (method) => {
    const setVisibility = (sut: AssetService, userId: string, id: string, visibility: AssetVisibility) => {
      const auth = factory.auth({ user: { id: userId }, session: { hasElevatedPermission: true } });
      return method === 'update'
        ? sut.update(auth, id, { visibility })
        : sut.updateAll(auth, { ids: [id], visibility });
    };

    it('should lock the whole stack', async () => {
      const { sut, ctx } = setupLock();
      const { user } = await ctx.newUser();
      const { asset: jpg } = await ctx.newAsset({ ownerId: user.id });
      const { asset: raw } = await ctx.newAsset({ ownerId: user.id });
      const { asset: other } = await ctx.newAsset({ ownerId: user.id });
      for (const { id } of [jpg, raw, other]) {
        await ctx.newExif({ assetId: id, make: 'Canon' });
      }
      await ctx.newStack({ ownerId: user.id }, [jpg.id, raw.id]);

      await setVisibility(sut, user.id, jpg.id, AssetVisibility.Locked);

      await expect(visibilityOf(raw.id)).resolves.toEqual({ visibility: AssetVisibility.Locked });
      await expect(visibilityOf(other.id)).resolves.toEqual({ visibility: AssetVisibility.Timeline });
      const [event, payload] = ctx.getMock(EventRepository).emit.mock.calls.at(-1)!;
      expect(event).toBe('AssetLockAll');
      expect(new Set((payload as { assetIds: string[] }).assetIds)).toEqual(new Set([jpg.id, raw.id]));
    });

    it('should unlock only what was selected', async () => {
      const { sut, ctx } = setupLock();
      const { user } = await ctx.newUser();
      const { asset: jpg } = await ctx.newAsset({ ownerId: user.id, visibility: AssetVisibility.Locked });
      const { asset: raw } = await ctx.newAsset({ ownerId: user.id, visibility: AssetVisibility.Locked });
      await ctx.newExif({ assetId: jpg.id, make: 'Canon' });
      await ctx.newStack({ ownerId: user.id }, [jpg.id, raw.id]);

      await setVisibility(sut, user.id, jpg.id, AssetVisibility.Timeline);

      await expect(visibilityOf(raw.id)).resolves.toEqual({ visibility: AssetVisibility.Locked });
    });

    it('should leave albums and shared links', async () => {
      const { sut, ctx } = setupLock();
      const { user } = await ctx.newUser();
      const { asset } = await ctx.newAsset({ ownerId: user.id });
      await ctx.newExif({ assetId: asset.id, make: 'Canon' });
      const { album } = await ctx.newAlbum({ ownerId: user.id }, [asset.id]);
      const { id: linkId } = await newLink(ctx, user.id, [asset.id]);

      await setVisibility(sut, user.id, asset.id, AssetVisibility.Locked);

      await expect(linkedAssets(linkId)).resolves.toEqual([]);
      await expect(ctx.get(AlbumRepository).getAssetIds(album.id, [asset.id])).resolves.toEqual(new Set());
    });
  });

  it('should not serve an asset locked before links were cleaned up, nor its motion video', async () => {
    const { ctx } = setupLock();
    const { user } = await ctx.newUser();
    const { asset: motion } = await ctx.newAsset({ ownerId: user.id, visibility: AssetVisibility.Hidden });
    const { asset } = await ctx.newAsset({
      ownerId: user.id,
      visibility: AssetVisibility.Locked,
      livePhotoVideoId: motion.id,
    });
    const { asset: shared } = await ctx.newAsset({ ownerId: user.id });
    const { id: linkId } = await newLink(ctx, user.id, [asset.id, shared.id]);

    const ids = new Set([asset.id, motion.id, shared.id]);
    await expect(ctx.get(AccessRepository).asset.checkSharedLinkAccess(linkId, ids)).resolves.toEqual(
      new Set([shared.id]),
    );

    const { sut } = newMediumService(SharedLinkService, {
      database,
      real: [SharedLinkAssetRepository],
      mock: [LoggingRepository],
    });
    await sut.onBootstrap();

    await expect(linkedAssets(linkId)).resolves.toEqual([{ assetId: shared.id }]);
  });

  it('should not give a partner the motion video of a locked photo', async () => {
    const { ctx } = setupLock();
    const { user } = await ctx.newUser();
    const { user: partner } = await ctx.newUser();
    await ctx.newPartner({ sharedById: user.id, sharedWithId: partner.id });
    const { asset: motion } = await ctx.newAsset({ ownerId: user.id, visibility: AssetVisibility.Hidden });
    await ctx.newAsset({ ownerId: user.id, visibility: AssetVisibility.Locked, livePhotoVideoId: motion.id });

    await expect(ctx.get(AccessRepository).asset.checkPartnerAccess(partner.id, new Set([motion.id]))).resolves.toEqual(
      new Set(),
    );
  });

  describe('covers of people', () => {
    it('should be replaced by a face that is not locked', async () => {
      const { sut, ctx } = setupPeople();
      const { asset, id } = await newCover(ctx, '/data/thumbs/replaced.jpeg');
      const { asset: open } = await ctx.newAsset({ ownerId: id.ownerId });
      const { assetFace } = await ctx.newAssetFace({ assetId: open.id, personGroupId: id.personGroupId });
      await ctx.get(AssetRepository).updateAll([asset.id], { visibility: AssetVisibility.Locked });

      await sut.onAssetsLock({ assetIds: [asset.id], userId: id.ownerId });

      await expect(ctx.get(PersonRepository).getByGroupId(id)).resolves.toMatchObject({
        faceAssetId: assetFace.id,
        thumbnailPath: '',
      });
      expect(ctx.getMock(StorageRepository).unlink).toHaveBeenCalledWith('/data/thumbs/replaced.jpeg');
      expect(ctx.getMock(JobRepository).queueAll).toHaveBeenCalledWith([
        { name: JobName.PersonGenerateThumbnail, data: id },
      ]);
    });

    it('should be removed at startup when every face is locked', async () => {
      const { sut, ctx } = setupPeople();
      const { asset, id } = await newCover(ctx, '/data/thumbs/removed.jpeg');
      await ctx.get(AssetRepository).updateAll([asset.id], { visibility: AssetVisibility.Locked });

      await sut.onBootstrap();

      await expect(ctx.get(PersonRepository).getByGroupId(id)).resolves.toMatchObject({
        faceAssetId: null,
        thumbnailPath: '',
      });
      expect(ctx.getMock(StorageRepository).unlink).toHaveBeenCalledWith('/data/thumbs/removed.jpeg');
    });
  });
});
