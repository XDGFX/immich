import 'package:collection/collection.dart';
import 'package:drift/drift.dart';
import 'package:immich_mobile/data/db/main/database.dart';
import 'package:immich_mobile/data/db/main/table/darkroom/member.drift.dart';
import 'package:immich_mobile/data/db/main/table/darkroom/sent.drift.dart';
import 'package:immich_mobile/data/db/main/table/darkroom/shoot.drift.dart';
import 'package:immich_mobile/data/db/main/table/local/asset.dart';
import 'package:immich_mobile/data/db/main/table/remote/asset.dart';
import 'package:immich_mobile/domain/models/darkroom.model.dart';
import 'package:immich_mobile/domain/services/local_sync.service.dart';

/// Which way from a time a batch of files runs.
enum DarkroomDirection { older, newer }

class DarkroomRepository {
  final Drift _db;

  const DarkroomRepository(this._db);

  /// Up to [limit] of [ownerId]'s photos nearest [from], taken before it or after it: those on the server, and
  /// those on the phone in albums chosen for backup or Lightroom's, that are on no server asset of the owner's.
  Future<List<DarkroomFile>> getFiles(
    String ownerId, {
    required DateTime from,
    required DarkroomDirection direction,
    required int limit,
  }) async {
    final (compare, order) = switch (direction) {
      DarkroomDirection.older => ('<', 'DESC'),
      DarkroomDirection.newer => ('>', 'ASC'),
    };
    final time = Variable<DateTime>(from.toUtc());

    final remoteRows = await _db
        .customSelect(
          '''
          SELECT rae.*, rex.city AS x_city, rex.state AS x_state, rex.country AS x_country, rex.file_size AS x_file_size,
            (SELECT lae.id FROM local_asset_entity lae WHERE lae.checksum = rae.checksum LIMIT 1) AS x_local_id,
            COALESCE(rae.software, (SELECT lae.software FROM local_asset_entity lae
              WHERE lae.checksum = rae.checksum AND lae.software IS NOT NULL LIMIT 1)) AS x_software,
            (SELECT lae.updated_at FROM local_asset_entity lae
              WHERE lae.checksum = rae.checksum AND lae.software IS NOT NULL LIMIT 1) AS x_saved_at
          FROM remote_asset_entity rae
          LEFT JOIN remote_exif_entity rex ON rex.asset_id = rae.id
          WHERE rae.owner_id = ?1 AND rae.deleted_at IS NULL AND rae.visibility = 0 AND rae.type = 1
            AND julianday(rae.created_at) $compare julianday(?2)
          ORDER BY julianday(rae.created_at) $order
          LIMIT ?3
          ''',
          variables: [Variable.withString(ownerId), time, Variable.withInt(limit)],
          readsFrom: {_db.remoteAssetEntity, _db.remoteExifEntity, _db.localAssetEntity},
        )
        .get();

    final localRows = await _db
        .customSelect(
          '''
          SELECT lae.* FROM local_asset_entity lae
          WHERE lae.type = 1
            AND julianday(lae.created_at) $compare julianday(?2)
            AND NOT EXISTS (SELECT 1 FROM remote_asset_entity rae WHERE rae.checksum = lae.checksum AND rae.owner_id = ?1)
            AND EXISTS (
              SELECT 1 FROM local_album_asset_entity laa
              INNER JOIN local_album_entity la ON laa.album_id = la.id
              WHERE laa.asset_id = lae.id AND (la.backup_selection = 0 OR la.name = ?4)
            )
            AND NOT EXISTS (
              SELECT 1 FROM local_album_asset_entity laa
              INNER JOIN local_album_entity la ON laa.album_id = la.id
              WHERE laa.asset_id = lae.id AND la.backup_selection = 2
            )
          ORDER BY julianday(lae.created_at) $order
          LIMIT ?3
          ''',
          variables: [
            Variable.withString(ownerId),
            time,
            Variable.withInt(limit),
            Variable.withString(lightroomExportAlbumName),
          ],
          readsFrom: {_db.localAssetEntity, _db.remoteAssetEntity, _db.localAlbumAssetEntity, _db.localAlbumEntity},
        )
        .get();

    final remote = [
      for (final row in remoteRows)
        DarkroomFile(
          _db.remoteAssetEntity.map(row.data).toDto(localId: row.readNullable<String>('x_local_id')),
          software: row.readNullable<String>('x_software'),
          savedAt: row.readNullable<DateTime>('x_saved_at'),
          place:
              row.readNullable<String>('x_city') ??
              row.readNullable<String>('x_state') ??
              row.readNullable<String>('x_country'),
          fileSize: row.readNullable<int>('x_file_size'),
        ),
    ];
    final local = [
      for (final row in localRows)
        switch (_db.localAssetEntity.map(row.data)) {
          final entity => DarkroomFile(entity.toDto(), software: entity.software, savedAt: entity.updatedAt),
        },
    ];

    final nearestFirst = [...remote, ...local].sorted(
      (a, b) => direction == DarkroomDirection.older ? b.takenAt.compareTo(a.takenAt) : a.takenAt.compareTo(b.takenAt),
    );
    return nearestFirst.take(limit).toList(growable: false);
  }

  /// The shoot that last changed of those holding any of [keys].
  Future<DarkroomShoot?> findShootWith(Iterable<String> keys) async {
    final shoot = _db.darkroomShootEntity;
    final member = _db.darkroomMemberEntity;
    final query = shoot.select().join([innerJoin(member, member.shootId.equalsExp(shoot.id))])
      ..where(member.assetKey.isIn(keys.toSet()))
      ..orderBy([OrderingTerm.desc(shoot.updatedAt)])
      ..limit(1);
    final row = await query.getSingleOrNull();
    return row == null ? null : _toShoot(row.readTable(shoot));
  }

  Future<DarkroomShoot?> getShoot(String id) async {
    final row = await (_db.darkroomShootEntity.select()..where((row) => row.id.equals(id))).getSingleOrNull();
    return row == null ? null : _toShoot(row);
  }

  Future<Set<String>> getMembers(String shootId) => _keys(_db.darkroomMemberEntity, shootId);

  Future<Set<String>> getSent(String shootId) => _keys(_db.darkroomSentEntity, shootId);

  Future<Set<String>> _keys(TableInfo<Table, dynamic> table, String shootId) async {
    final rows = await _db
        .customSelect(
          'SELECT asset_key FROM ${table.actualTableName} WHERE shoot_id = ?1',
          variables: [Variable.withString(shootId)],
          readsFrom: {table},
        )
        .get();
    return {for (final row in rows) row.read<String>('asset_key')};
  }

  /// When the first and the last of the photos in [shootId] were taken, of those still in the library.
  Future<({DateTime first, DateTime last})?> getTakenRange(String shootId) async {
    final row = await _db
        .customSelect(
          '''
          SELECT MIN(julianday(taken)) AS first_day, MAX(julianday(taken)) AS last_day FROM (
            SELECT rae.created_at AS taken FROM darkroom_member_entity m
              INNER JOIN remote_asset_entity rae ON m.asset_key = 'r:' || rae.id WHERE m.shoot_id = ?1
            UNION ALL
            SELECT lae.created_at AS taken FROM darkroom_member_entity m
              INNER JOIN local_asset_entity lae ON m.asset_key = 'l:' || lae.id WHERE m.shoot_id = ?1
          )
          ''',
          variables: [Variable.withString(shootId)],
          readsFrom: {_db.darkroomMemberEntity, _db.remoteAssetEntity, _db.localAssetEntity},
        )
        .getSingle();
    final first = row.readNullable<double>('first_day');
    final last = row.readNullable<double>('last_day');
    return first == null || last == null ? null : (first: _fromJulianDay(first), last: _fromJulianDay(last));
  }

  Future<void> createShoot(String id) =>
      _db.darkroomShootEntity.insertOne(DarkroomShootEntityCompanion.insert(id: id), mode: InsertMode.insertOrIgnore);

  Future<void> setAlbum(String shootId, String albumId) => _updateShoot(
    shootId,
    DarkroomShootEntityCompanion(albumId: Value(albumId), updatedAt: Value(DateTime.now().toUtc())),
  );

  Future<void> setCustomName(String shootId, String? name) => _updateShoot(
    shootId,
    DarkroomShootEntityCompanion(customName: Value(name), updatedAt: Value(DateTime.now().toUtc())),
  );

  Future<void> _updateShoot(String shootId, DarkroomShootEntityCompanion companion) =>
      (_db.darkroomShootEntity.update()..where((row) => row.id.equals(shootId))).write(companion);

  /// Makes [keys] the whole of the shoot's members.
  Future<void> setMembers(String shootId, Set<String> keys) => _db.transaction(() async {
    await (_db.darkroomMemberEntity.delete()..where((row) => row.shootId.equals(shootId))).go();
    await _db.batch(
      (batch) => batch.insertAll(_db.darkroomMemberEntity, [
        for (final key in keys) DarkroomMemberEntityCompanion.insert(shootId: shootId, assetKey: key),
      ]),
    );
    await _updateShoot(shootId, DarkroomShootEntityCompanion(updatedAt: Value(DateTime.now().toUtc())));
  });

  Future<void> addSent(String shootId, Set<String> keys, DateTime sentAt) => _db.batch(
    (batch) => batch.insertAllOnConflictUpdate(_db.darkroomSentEntity, [
      for (final key in keys)
        DarkroomSentEntityCompanion.insert(shootId: shootId, assetKey: key, sentAt: sentAt.toUtc()),
    ]),
  );
}

DarkroomShoot _toShoot(DarkroomShootEntityData row) => (id: row.id, albumId: row.albumId, customName: row.customName);

// julianday 2440587.5 is the Unix epoch.
DateTime _fromJulianDay(double day) =>
    DateTime.fromMillisecondsSinceEpoch(((day - 2440587.5) * Duration.millisecondsPerDay).round(), isUtc: true);
