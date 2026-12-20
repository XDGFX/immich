import 'package:drift/drift.dart';
import 'package:immich_mobile/data/db/main/table/local/asset.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/services/local_sync.service.dart';
import 'package:immich_mobile/infrastructure/repositories/local_album.repository.dart';

extension LightroomAlbumFiles on LocalAlbumRepository {
  /// Every file in the device albums named [lightroomExportAlbumName].
  Future<List<LocalAsset>> lightroomAlbumFiles() {
    final db = attachedDatabase;
    final query = db.localAssetEntity.select().join([
      innerJoin(db.localAlbumAssetEntity, db.localAlbumAssetEntity.assetId.equalsExp(db.localAssetEntity.id)),
      innerJoin(db.localAlbumEntity, db.localAlbumEntity.id.equalsExp(db.localAlbumAssetEntity.albumId)),
    ])..where(db.localAlbumEntity.name.equals(lightroomExportAlbumName));
    return query.map((row) => row.readTable(db.localAssetEntity).toDto()).get();
  }
}
