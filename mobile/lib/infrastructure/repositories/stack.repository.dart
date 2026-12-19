import 'package:drift/drift.dart';
import 'package:immich_mobile/data/db/main/database.dart';
import 'package:immich_mobile/data/db/main/table/remote/stack.drift.dart';
import 'package:openapi/api.dart';

typedef WholeShot = ({List<String> remoteIds, List<String> localIds});

class StackRepository {
  final Drift _db;
  final StacksApi _api;

  const StackRepository(this._db, this._api);

  Stream<String?> watchPrimaryAssetId(String stackId) {
    final query = _db.stackEntity.selectOnly()
      ..addColumns([_db.stackEntity.primaryAssetId])
      ..where(_db.stackEntity.id.equals(stackId));
    return query.map((row) => row.read(_db.stackEntity.primaryAssetId)).watchSingleOrNull();
  }

  /// The members of the stack not yet in the trash, and the copies of them this device holds.
  Future<WholeShot> getWholeShot(String stackId) async {
    final memberQuery = _db.remoteAssetEntity.select()
      ..where((row) => row.stackId.equals(stackId) & row.deletedAt.isNull());
    final members = await memberQuery.get();

    // Stack members carry no device id, so their copies are matched by checksum.
    final copyQuery = _db.localAssetEntity.selectOnly()
      ..addColumns([_db.localAssetEntity.id])
      ..where(_db.localAssetEntity.checksum.isIn(members.map((member) => member.checksum)));
    final localIds = await copyQuery.map((row) => row.read(_db.localAssetEntity.id)!).get();

    return (remoteIds: members.map((member) => member.id).toList(growable: false), localIds: localIds);
  }

  /// Asks the server first, so a refused request leaves the timeline as it was.
  Future<void> setPrimaryAsset(String stackId, String assetId) async {
    await _api.updateStack(stackId, StackUpdateDto(primaryAssetId: Optional.present(assetId)));
    await (_db.stackEntity.update()..where((row) => row.id.equals(stackId))).write(
      StackEntityCompanion(primaryAssetId: Value(assetId)),
    );
  }
}
