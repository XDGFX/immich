import 'package:drift/drift.dart';
import 'package:immich_mobile/data/db/main/database.dart';
import 'package:immich_mobile/data/db/main/table/remote/stack.drift.dart';
import 'package:openapi/api.dart';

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

  /// Asks the server first, so a refused request leaves the timeline as it was.
  Future<void> setPrimaryAsset(String stackId, String assetId) async {
    await _api.updateStack(stackId, StackUpdateDto(primaryAssetId: Optional.present(assetId)));
    await (_db.stackEntity.update()..where((row) => row.id.equals(stackId))).write(
      StackEntityCompanion(primaryAssetId: Value(assetId)),
    );
  }
}
