import 'package:drift/drift.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/infrastructure/repositories/timeline.repository.dart';

extension TimelineDay on TimelineRepository {
  /// A local date on the day the main timeline shows [asset] under
  ///
  /// A photo on the server is under the day it was taken where it was taken, a photo only on the phone under the day
  /// in the phone's time zone; neither has to be the day of its `createdAt`.
  Future<DateTime> dayOf(BaseAsset asset) async {
    final db = attachedDatabase;
    final remoteId = asset.remoteId;
    final localId = asset.localId;

    String? groupDate;
    if (remoteId != null) {
      final query = db.remoteAssetEntity.selectOnly()
        ..addColumns([db.remoteAssetEntity.groupDate])
        ..where(db.remoteAssetEntity.id.equals(remoteId));
      groupDate = await query.map((row) => row.read(db.remoteAssetEntity.groupDate)).getSingleOrNull();
    }
    if (groupDate == null && localId != null) {
      final query = db.localAssetEntity.selectOnly()
        ..addColumns([db.localAssetEntity.groupDate])
        ..where(db.localAssetEntity.id.equals(localId));
      groupDate = await query.map((row) => row.read(db.localAssetEntity.groupDate)).getSingleOrNull();
    }

    final day = groupDate == null ? null : DateTime.tryParse(groupDate);
    return day ?? asset.createdAt.toLocal();
  }
}
