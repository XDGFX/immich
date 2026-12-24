import 'package:drift/drift.dart';
import 'package:immich_mobile/data/db/main/database.dart';
import 'package:immich_mobile/data/db/main/table/local/asset.drift.dart';
import 'package:immich_mobile/data/db/main/table/remote/asset.drift.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/utils/lightroom_target.dart';
import 'package:immich_mobile/domain/utils/made_by.dart';

/// A server copy of a Lightroom export whose time zone is not its shot's.
typedef MisplacedExport = ({String remoteId, DateTime takenAt, Duration shotOffset});

/// Finds the shot a Lightroom export was made from: Lightroom keeps the shot's instant, but writes it in the zone the
/// phone is in at export.
class ExportShotRepository {
  final Drift _db;

  const ExportShotRepository(this._db);

  /// Puts each export that is only on the phone under its shot's day in the timeline.
  Future<void> placeOnShotDay() async {
    final exports = await _exports();
    final known = _checksumsOf(exports);
    final moves = <String, String>{};
    for (final (:local, :remote) in exports) {
      if (remote != null) {
        continue;
      }
      final onServer = await _serverShot(local.createdAt, known);
      final day = onServer.isNotEmpty
          ? _only(onServer.map((file) => file.groupDate))
          : _only(await _phoneShotDays(local.createdAt));
      if (day != null && day != local.groupDate) {
        moves[local.id] = day;
      }
    }
    if (moves.isEmpty) {
      return;
    }
    await _db.batch((batch) {
      for (final MapEntry(key: id, value: day) in moves.entries) {
        batch.update(
          _db.localAssetEntity,
          LocalAssetEntityCompanion(groupDate: Value(day)),
          where: (row) => row.id.equals(id),
        );
      }
    });
  }

  /// My uploaded exports whose zone on the server differs from their shot's.
  Future<List<MisplacedExport>> misplacedOnServer() async {
    final exports = await _exports();
    final known = _checksumsOf(exports);
    final misplaced = <String, MisplacedExport>{};
    for (final (local: _, :remote) in exports) {
      final offset = remote == null ? null : _offsetOf(remote);
      if (remote == null || offset == null) {
        continue;
      }
      final shotOffset = await _serverShotOffset(remote.createdAt, known);
      if (shotOffset != null && shotOffset != offset) {
        misplaced[remote.id] = (remoteId: remote.id, takenAt: remote.createdAt, shotOffset: shotOffset);
      }
    }
    return misplaced.values.toList();
  }

  /// The UTC offset where the shot of a phone-only [export] was taken; null when the server has no copy of the shot.
  Future<Duration?> shotOffsetOf(LocalAsset export) async =>
      _serverShotOffset(export.createdAt, _checksumsOf(await _exports()));

  Future<List<({LocalAssetEntityData local, RemoteAssetEntityData? remote})>> _exports() async {
    final local = _db.localAssetEntity;
    final remote = _db.remoteAssetEntity;
    final rows = await (local.select()..where((row) => row.software.isNotNull() & row.software.equals('').not())).join([
      leftOuterJoin(remote, remote.checksum.equalsExp(local.checksum) & _isMine & remote.deletedAt.isNull()),
    ]).get();
    return [
      for (final row in rows)
        if (row.readTable(local) case final file when isLightroomExport(name: file.name, software: file.software))
          (local: file, remote: row.readTableOrNull(remote)),
    ];
  }

  Future<Duration?> _serverShotOffset(DateTime takenAt, Set<String> exports) async =>
      _only((await _serverShot(takenAt, exports)).map(_offsetOf));

  /// My server files taken in the second of [takenAt] that are not [exports]: the RAWs, or without one the rest.
  Future<List<RemoteAssetEntityData>> _serverShot(DateTime takenAt, Set<String> exports) async {
    final (second, next) = _secondOf(takenAt);
    final found =
        await (_db.remoteAssetEntity.select()..where(
              (row) =>
                  _isMine &
                  row.visibility.isInValues([AssetVisibility.timeline, AssetVisibility.archive]) &
                  row.deletedAt.isNull() &
                  row.createdAt.isBiggerOrEqualValue(second) &
                  row.createdAt.isSmallerThanValue(next),
            ))
            .get();
    final shot = found.where((file) => !exports.contains(file.checksum)).toList();
    final raws = shot.where((file) => isRawName(file.name)).toList();
    return raws.isEmpty ? shot : raws;
  }

  /// The days of the camera's own phone files taken in the second of [takenAt].
  Future<List<String?>> _phoneShotDays(DateTime takenAt) {
    final (second, next) = _secondOf(takenAt);
    return (_db.localAssetEntity.select()..where(
          (row) =>
              row.software.equals('') &
              row.createdAt.isBiggerOrEqualValue(second) &
              row.createdAt.isSmallerThanValue(next),
        ))
        .map((row) => row.groupDate)
        .get();
  }

  Expression<bool> get _isMine =>
      _db.remoteAssetEntity.ownerId.isInQuery(_db.authUserEntity.selectOnly()..addColumns([_db.authUserEntity.id]));

  static Set<String> _checksumsOf(List<({LocalAssetEntityData local, RemoteAssetEntityData? remote})> exports) => {
    for (final export in exports) ?export.local.checksum,
  };

  static (DateTime, DateTime) _secondOf(DateTime takenAt) {
    final second = DateTime.fromMillisecondsSinceEpoch(takenAt.millisecondsSinceEpoch ~/ 1000 * 1000, isUtc: true);
    return (second, second.add(const Duration(seconds: 1)));
  }

  static Duration? _offsetOf(RemoteAssetEntityData file) {
    final offset = file.localDateTime?.difference(file.createdAt);
    return offset == null ? null : Duration(minutes: (offset.inSeconds / 60).round());
  }

  /// The one value all of [values] share; null when they differ or there are none.
  static T? _only<T extends Object>(Iterable<T?> values) {
    final distinct = values.toSet();
    return distinct.length == 1 ? distinct.single : null;
  }
}
