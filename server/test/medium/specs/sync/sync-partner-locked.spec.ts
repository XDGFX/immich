import { Kysely } from 'kysely';
import { AssetVisibility, SyncEntityType, SyncRequestType } from 'src/enum.js';
import { AssetRepository } from 'src/repositories/asset.repository.js';
import { DB } from 'src/schema/index.js';
import { SyncTestContext } from 'test/medium.factory.js';
import { getKyselyDB } from 'test/utils.js';

let defaultDatabase: Kysely<DB>;

const setup = async () => {
  const ctx = new SyncTestContext(defaultDatabase);
  const { auth } = await ctx.newSyncAuthUser();
  const { user: partner } = await ctx.newUser();
  await ctx.newPartner({ sharedById: partner.id, sharedWithId: auth.user.id });
  return { auth, ctx, partner };
};

const setVisibility = async (ctx: SyncTestContext, id: string, visibility: AssetVisibility) => {
  await ctx.get(AssetRepository).updateAll([id], { visibility });
  await ctx.get(AssetRepository).resyncRelated([id]);
};

beforeAll(async () => {
  defaultDatabase = await getKyselyDB();
});

describe('locked assets of a partner', () => {
  it('should overwrite what was synced before the lock, and bring it back after', async () => {
    const { auth, ctx, partner } = await setup();
    const { asset } = await ctx.newAsset({
      ownerId: partner.id,
      originalFileName: 'private.jpg',
      thumbhash: Buffer.from('thumbhash'),
    });
    await ctx.newExif({
      assetId: asset.id,
      description: 'private',
      city: 'Perth',
      latitude: -31,
      longitude: 115,
      software: 'Editor',
    });
    const types = [SyncRequestType.PartnerAssetsV2, SyncRequestType.PartnerAssetExifsV1];
    await ctx.syncAckAll(auth, await ctx.syncStream(auth, types));

    await setVisibility(ctx, asset.id, AssetVisibility.Locked);

    const locked = await ctx.syncStream(auth, types);
    expect(locked).toEqual([
      expect.objectContaining({
        type: SyncEntityType.PartnerAssetV2,
        data: expect.objectContaining({
          id: asset.id,
          visibility: AssetVisibility.Locked,
          originalFileName: '',
          thumbhash: null,
          fileCreatedAt: null,
          localDateTime: null,
          livePhotoVideoId: null,
          width: null,
        }),
      }),
      expect.objectContaining({
        type: SyncEntityType.PartnerAssetExifV1,
        data: expect.objectContaining({ assetId: asset.id, software: null }),
      }),
      expect.objectContaining({ type: SyncEntityType.SyncCompleteV1 }),
    ]);
    expect((locked[0] as { data: { checksum: string } }).data.checksum).not.toBe(
      Buffer.from(asset.checksum as Buffer).toString('base64'),
    );
    const exif = Object.entries((locked[1] as { data: Record<string, unknown> }).data);
    expect(exif.filter(([key, value]) => key !== 'assetId' && value !== null)).toEqual([]);
    await ctx.syncAckAll(auth, locked);

    await setVisibility(ctx, asset.id, AssetVisibility.Timeline);

    await expect(ctx.syncStream(auth, types)).resolves.toEqual([
      expect.objectContaining({ data: expect.objectContaining({ originalFileName: 'private.jpg' }) }),
      expect.objectContaining({ data: expect.objectContaining({ description: 'private', city: 'Perth' }) }),
      expect.objectContaining({ type: SyncEntityType.SyncCompleteV1 }),
    ]);
  });

  it('should give two locked assets different checksums', async () => {
    const { auth, ctx, partner } = await setup();
    await ctx.newAsset({ ownerId: partner.id, visibility: AssetVisibility.Locked });
    await ctx.newAsset({ ownerId: partner.id, visibility: AssetVisibility.Locked });

    const response = await ctx.syncStream(auth, [SyncRequestType.PartnerAssetsV2]);

    const checksums = response.slice(0, 2).map((item) => (item as { data: { checksum: string } }).data.checksum);
    expect(new Set(checksums).size).toBe(2);
  });

  it('should hide the motion video of a locked photo', async () => {
    const { auth, ctx, partner } = await setup();
    const { asset: motion } = await ctx.newAsset({
      ownerId: partner.id,
      visibility: AssetVisibility.Hidden,
      originalFileName: 'private.mp4',
    });
    const { asset: still } = await ctx.newAsset({ ownerId: partner.id, livePhotoVideoId: motion.id });
    await ctx.syncAckAll(auth, await ctx.syncStream(auth, [SyncRequestType.PartnerAssetsV2]));

    await setVisibility(ctx, still.id, AssetVisibility.Locked);

    const response = await ctx.syncStream(auth, [SyncRequestType.PartnerAssetsV2]);
    expect(response).toContainEqual(
      expect.objectContaining({ data: expect.objectContaining({ id: motion.id, originalFileName: '' }) }),
    );
  });
});
