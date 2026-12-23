import 'package:drift/drift.dart';
import 'package:immich_mobile/data/db/main/database.dart';
import 'package:immich_mobile/data/db/main/table/local/asset.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/platform/lightroom_api.g.dart';

class LightroomRepository {
  final Drift _db;
  final LightroomApi _api;

  const LightroomRepository(this._db, this._api);

  Future<List<LocalAsset>> getDeviceAssetsNamedFrom(String prefix) {
    final query = _db.localAssetEntity.select()..where((row) => row.name.like('$prefix%'));
    return query.map((row) => row.toDto()).get();
  }

  Future<LightroomOpenResult> openDeviceImage(String mediaId, String mimeType) =>
      _api.openDeviceImage(mediaId, mimeType);

  Future<LightroomOpenResult> openCachedFile(String path, String mimeType) => _api.openCachedFile(path, mimeType);

  Future<List<String>> missingDeviceImages(List<String> mediaIds) => _api.missingDeviceImages(mediaIds);

  Future<LightroomOpenResult> send(List<String> mediaIds, List<String> cachedPaths) =>
      _api.sendToLightroom(mediaIds, cachedPaths);
}
