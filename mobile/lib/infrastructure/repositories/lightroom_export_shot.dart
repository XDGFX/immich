import 'package:collection/collection.dart';
import 'package:drift/drift.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/utils/lightroom_export_time.dart';
import 'package:immich_mobile/domain/utils/lightroom_target.dart';
import 'package:immich_mobile/infrastructure/repositories/timeline.repository.dart';

// The camera's own files of a shot, as merged_asset.drift matches them.
bool _isShotOriginal(String name, String key) => name.startsWith('$key.RAW-01.') || name == '$key.RAW-02.ORIGINAL.dng';

extension LightroomExportShot on TimelineRepository {
  /// The date, time and UTC offset the detail sheet shows for [asset], a file only on the phone, when it is a
  /// Lightroom export; null otherwise.
  Future<(DateTime, Duration)?> shotTimeOfExport(LocalAsset asset, {required String userId}) async {
    final key = shotKey(asset.name);
    final named = pixelNameInstant(asset.name);
    if (key == null || named == null) {
      return null;
    }

    final db = attachedDatabase;
    final albumQuery =
        db.localAlbumAssetEntity.selectOnly().join([
            innerJoin(db.localAlbumEntity, db.localAlbumEntity.id.equalsExp(db.localAlbumAssetEntity.albumId)),
          ])
          ..addColumns([db.localAlbumEntity.name])
          ..where(db.localAlbumAssetEntity.assetId.equals(asset.id));
    final albumNames = await albumQuery.map((row) => row.read(db.localAlbumEntity.name)!).get();
    if (!isLightroomExportIn(asset.name, albumNames)) {
      return null;
    }

    final from = named.subtract(shotFileWindow);
    final to = named.add(shotFileWindow);
    final onServer =
        await (db.remoteAssetEntity.select()..where(
              (row) =>
                  row.ownerId.equals(userId) &
                  row.visibility.equalsValue(AssetVisibility.timeline) &
                  row.deletedAt.isNull() &
                  row.groupDate.isNotNull() &
                  row.createdAt.isBetweenValues(from, to),
            ))
            .get();
    final onPhone =
        await (db.localAssetEntity.select()
              ..where((row) => row.groupDate.isNotNull() & row.createdAt.isBetweenValues(from, to)))
            .get();

    final serverFile = onServer.firstWhereOrNull((row) => _isShotOriginal(row.name, key));
    final phoneFile = onPhone.firstWhereOrNull((row) => _isShotOriginal(row.name, key));
    return lightroomExportShotTime(
      asset.name,
      albumNames: albumNames,
      onServer: serverFile == null ? null : (createdAt: serverFile.createdAt, localDateTime: serverFile.localDateTime),
      onPhone: phoneFile == null ? null : (createdAt: phoneFile.createdAt, localDateTime: null),
    );
  }
}
