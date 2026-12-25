import { Kysely } from 'kysely';
import { AssetVisibility } from 'src/enum.js';
import { LoggingRepository } from 'src/repositories/logging.repository.js';
import { ViewRepository } from 'src/repositories/view-repository.js';
import { DB } from 'src/schema/index.js';
import { BaseService } from 'src/services/base.service.js';
import { newMediumService } from 'test/medium.factory.js';
import { getKyselyDB } from 'test/utils.js';

let defaultDatabase: Kysely<DB>;

const setup = () => {
  const { ctx } = newMediumService(BaseService, {
    database: defaultDatabase,
    real: [],
    mock: [LoggingRepository],
  });
  return { ctx, sut: ctx.get(ViewRepository) };
};

beforeAll(async () => {
  defaultDatabase = await getKyselyDB();
});

describe(ViewRepository.name, () => {
  describe('getAssetsByOriginalPath', () => {
    it('should only return assets directly in the folder', async () => {
      const { ctx, sut } = setup();
      const { user } = await ctx.newUser();
      const { asset } = await ctx.newAsset({ ownerId: user.id, originalPath: '/photos/a_b/1.jpg' });
      await ctx.newAsset({ ownerId: user.id, originalPath: '/photos/a_b/sub/2.jpg' });
      await ctx.newAsset({ ownerId: user.id, originalPath: '/photos/a-b/3.jpg' });
      await ctx.newAsset({ ownerId: user.id, originalPath: '/backup/photos/a_b/4.jpg' });
      const { asset: rootAsset } = await ctx.newAsset({ ownerId: user.id, originalPath: '/5.jpg' });

      const getIds = async (path: string) => {
        const assets = await sut.getAssetsByOriginalPath(user.id, path, AssetVisibility.Timeline);
        return assets.map(({ id }) => id);
      };

      for (const path of ['/photos/a_b', '/photos/a_b/', 'photos/a_b']) {
        await expect(getIds(path)).resolves.toEqual([asset.id]);
      }
      await expect(getIds('/')).resolves.toEqual([rootAsset.id]);
    });
  });

  it('should keep locked folders and their assets apart from the others', async () => {
    const { ctx, sut } = setup();
    const { user } = await ctx.newUser();
    const { user: other } = await ctx.newUser();
    const { asset: open } = await ctx.newAsset({ ownerId: user.id, originalPath: '/both/1.jpg' });
    const { asset: locked } = await ctx.newAsset({
      ownerId: user.id,
      originalPath: '/both/2.jpg',
      visibility: AssetVisibility.Locked,
    });
    await ctx.newAsset({ ownerId: user.id, originalPath: '/secret/3.jpg', visibility: AssetVisibility.Locked });
    await ctx.newAsset({ ownerId: other.id, originalPath: '/theirs/4.jpg', visibility: AssetVisibility.Locked });

    for (const [visibility, paths, asset] of [
      [AssetVisibility.Timeline, ['/both'], open],
      [AssetVisibility.Locked, ['/both', '/secret'], locked],
    ] as const) {
      await expect(sut.getUniqueOriginalPaths(user.id, visibility)).resolves.toEqual(paths);
      await expect(sut.getAssetsByOriginalPath(user.id, '/both', visibility)).resolves.toEqual([
        expect.objectContaining({ id: asset.id }),
      ]);
    }
  });
});
