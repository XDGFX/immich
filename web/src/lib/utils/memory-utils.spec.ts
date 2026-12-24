import { getMemoryCover, sortByLaneOrder } from '#lib/utils/memory-utils.ts';
import { factory } from '#test/common/factories.ts';
import { AssetTypeEnum, MemoryType } from '@immich/sdk';

const collection = (data: { rank?: number; coverAssetId?: string }, assets = [factory.asset()]) =>
  factory.memory({ type: MemoryType.Collection, data: { kind: 'any', title: 'Any', ...data }, assets });

describe('sortByLaneOrder', () => {
  it('should put a birthday between the cards the server ranks around it', () => {
    const birthday = factory.memory({ type: MemoryType.Birthday });
    const recap = collection({ rank: 0.4 });
    const trip = collection({ rank: 2.1 });
    const pick = collection({ rank: 5.2 });
    const onThisDay = factory.memory({ type: MemoryType.OnThisDay });

    const sorted = sortByLaneOrder([pick, onThisDay, trip, birthday, recap]);

    expect(sorted.map(({ id }) => id)).toEqual([recap, birthday, trip, onThisDay, pick].map(({ id }) => id));
  });

  it('should keep the order it was given for cards of the same rank', () => {
    const memories = [factory.memory(), factory.memory(), factory.memory()];

    expect(sortByLaneOrder(memories)).toEqual(memories);
  });
});

describe('getMemoryCover', () => {
  it('should use the cover the server chose', () => {
    const [first, second] = [factory.asset(), factory.asset()];

    expect(getMemoryCover(collection({ coverAssetId: second.id }, [first, second]))).toBe(second);
  });

  it('should use the first photo when the cover is gone', () => {
    const [video, photo] = [factory.asset({ type: AssetTypeEnum.Video }), factory.asset()];

    expect(getMemoryCover(collection({ coverAssetId: crypto.randomUUID() }, [video, photo]))).toBe(photo);
  });

  it('should use the first asset of other memories', () => {
    const assets = [factory.asset({ type: AssetTypeEnum.Video }), factory.asset()];

    expect(getMemoryCover(factory.memory({ assets }))).toBe(assets[0]);
  });
});
