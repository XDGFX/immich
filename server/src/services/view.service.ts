import { Injectable } from '@nestjs/common';
import { AssetResponseDto, mapAsset } from 'src/dtos/asset-response.dto.js';
import { AuthDto } from 'src/dtos/auth.dto.js';
import { FolderAssetsDto, FolderPathsDto } from 'src/dtos/view.dto.js';
import { AssetVisibility } from 'src/enum.js';
import { BaseService } from 'src/services/base.service.js';
import { requireElevatedPermission } from 'src/utils/access.js';

@Injectable()
export class ViewService extends BaseService {
  async getUniqueOriginalPaths(
    auth: AuthDto,
    { visibility = AssetVisibility.Timeline }: FolderPathsDto,
  ): Promise<string[]> {
    if (visibility === AssetVisibility.Locked) {
      requireElevatedPermission(auth);
    }

    return this.viewRepository.getUniqueOriginalPaths(auth.user.id, visibility);
  }

  async getAssetsByOriginalPath(
    auth: AuthDto,
    { path, visibility = AssetVisibility.Timeline }: FolderAssetsDto,
  ): Promise<AssetResponseDto[]> {
    if (visibility === AssetVisibility.Locked) {
      requireElevatedPermission(auth);
    }

    const assets = await this.viewRepository.getAssetsByOriginalPath(auth.user.id, path, visibility);
    return assets.map((asset) => mapAsset(asset, { auth }));
  }
}
