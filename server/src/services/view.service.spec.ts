import { UnauthorizedException } from '@nestjs/common';
import { mapAsset } from 'src/dtos/asset-response.dto.js';
import { AssetVisibility } from 'src/enum.js';
import { ViewService } from 'src/services/view.service.js';
import { AssetFactory } from 'test/factories/asset.factory.js';
import { authStub } from 'test/fixtures/auth.stub.js';
import { getForAsset } from 'test/mappers.js';
import { ServiceMocks, newTestService } from 'test/utils.js';

describe(ViewService.name, () => {
  let sut: ViewService;
  let mocks: ServiceMocks;

  beforeEach(() => {
    ({ sut, mocks } = newTestService(ViewService));
  });

  it('should work', () => {
    expect(sut).toBeDefined();
  });

  describe('getUniqueOriginalPaths', () => {
    it('should return unique original paths', async () => {
      const mockPaths = ['path1', 'path2', 'path3'];
      mocks.view.getUniqueOriginalPaths.mockResolvedValue(mockPaths);

      const result = await sut.getUniqueOriginalPaths(authStub.admin, {});

      expect(result).toEqual(mockPaths);
      expect(mocks.view.getUniqueOriginalPaths).toHaveBeenCalledWith(authStub.admin.user.id, AssetVisibility.Timeline);
    });
  });

  describe('getAssetsByOriginalPath', () => {
    it('should return assets by original path', async () => {
      const path = '/asset';

      const asset1 = AssetFactory.create({ originalPath: '/asset/path1' });
      const asset2 = AssetFactory.create({ originalPath: '/asset/path2' });

      const mockAssets = [asset1, asset2];

      const mockAssetReponseDto = mockAssets.map((asset) => mapAsset(getForAsset(asset), { auth: authStub.admin }));

      mocks.view.getAssetsByOriginalPath.mockResolvedValue(mockAssets as any);

      const result = await sut.getAssetsByOriginalPath(authStub.admin, { path });
      expect(result).toEqual(mockAssetReponseDto);
      expect(mocks.view.getAssetsByOriginalPath).toHaveBeenCalledWith(
        authStub.admin.user.id,
        path,
        AssetVisibility.Timeline,
      );
    });
  });

  describe('locked folders', () => {
    const visibility = AssetVisibility.Locked;

    it('should need an unlocked session', async () => {
      await expect(sut.getUniqueOriginalPaths(authStub.admin, { visibility })).rejects.toThrow(UnauthorizedException);
      await expect(sut.getAssetsByOriginalPath(authStub.admin, { path: '/', visibility })).rejects.toThrow(
        UnauthorizedException,
      );
      expect(mocks.view.getUniqueOriginalPaths).not.toHaveBeenCalled();
      expect(mocks.view.getAssetsByOriginalPath).not.toHaveBeenCalled();
    });

    it('should list only locked files once unlocked', async () => {
      const auth = authStub.adminWithElevatedPermission;
      mocks.view.getUniqueOriginalPaths.mockResolvedValue(['/locked']);
      mocks.view.getAssetsByOriginalPath.mockResolvedValue([]);

      await expect(sut.getUniqueOriginalPaths(auth, { visibility })).resolves.toEqual(['/locked']);
      await sut.getAssetsByOriginalPath(auth, { path: '/locked', visibility });

      expect(mocks.view.getUniqueOriginalPaths).toHaveBeenCalledWith(auth.user.id, visibility);
      expect(mocks.view.getAssetsByOriginalPath).toHaveBeenCalledWith(auth.user.id, '/locked', visibility);
    });
  });
});
