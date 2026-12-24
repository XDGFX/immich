import { AssetTypeEnum, MemoryType, type MemoryResponseDto } from '@immich/sdk';
import { sortBy } from 'lodash-es';

/** Where memories without a rank of their own go among the ranked ones; the server has the full order in `MemoryLane`. */
const laneRank = { [MemoryType.Birthday]: 1, [MemoryType.OnThisDay]: 4, [MemoryType.Collection]: 5 };

export const sortByLaneOrder = (memories: MemoryResponseDto[]) =>
  sortBy(memories, ({ type, data }) => data.rank ?? laneRank[type]);

export const getMemoryCover = ({ type, data, assets }: MemoryResponseDto) =>
  type === MemoryType.Collection
    ? (assets.find(({ id }) => id === data.coverAssetId) ??
      assets.find(({ type }) => type === AssetTypeEnum.Image) ??
      assets[0])
    : assets[0];
