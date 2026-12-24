import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/memory.model.dart';

import '../../unit/factories/remote_asset_factory.dart';

void main() {
  Memory collection({required String? coverAssetId, required List<RemoteAsset> assets}) => Memory(
    id: 'memory-1',
    createdAt: DateTime(2026),
    updatedAt: DateTime(2026),
    ownerId: 'user-1',
    type: MemoryTypeEnum.collection,
    data: MemoryData(kind: 'any', title: 'Any', coverAssetId: coverAssetId),
    isSaved: false,
    memoryAt: DateTime(2026),
    assets: assets,
  );

  group('cover', () {
    test('is the asset the server chose', () {
      final [first, second] = [RemoteAssetFactory.create(), RemoteAssetFactory.create()];

      expect(collection(coverAssetId: second.id, assets: [first, second]).cover, second);
    });

    test('is the first photo when the chosen asset is gone', () {
      final [video, photo] = [RemoteAssetFactory.create(type: AssetType.video), RemoteAssetFactory.create()];

      expect(collection(coverAssetId: 'gone', assets: [video, photo]).cover, photo);
    });
  });

  group('MemoryData.fromJson', () {
    test('reads a collection, which has no year', () {
      final data = MemoryData.fromJson('{"kind":"trip","title":"Six days in Porto","subtitle":"June 2019","rank":2}');

      expect(data, const MemoryData(kind: 'trip', title: 'Six days in Porto', subtitle: 'June 2019', rank: 2));
    });

    test('reads what it wrote', () {
      const data = MemoryData(kind: 'trip', title: 'Six days in Porto', rank: 2.25, coverAssetId: 'asset-1');

      expect(MemoryData.fromJson(data.toJson()), data);
    });
  });
}
