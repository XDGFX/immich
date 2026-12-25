import 'dart:async';
import 'dart:math';

import 'package:collection/collection.dart';
import 'package:drift/drift.dart';
import 'package:immich_mobile/data/db/main/database.dart';
import 'package:immich_mobile/data/db/main/query/merged_asset.drift.dart';
import 'package:immich_mobile/data/db/main/table/local/asset.dart';
import 'package:immich_mobile/data/db/main/table/remote/asset.dart';
import 'package:immich_mobile/data/db/main/table/remote/asset.drift.dart';
import 'package:immich_mobile/domain/models/album/album.model.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/locked_view.model.dart';
import 'package:immich_mobile/domain/models/map.model.dart';
import 'package:immich_mobile/domain/models/person.model.dart';
import 'package:immich_mobile/domain/models/personal_setting.model.dart';
import 'package:immich_mobile/domain/models/timeline.model.dart';
import 'package:immich_mobile/domain/services/timeline.service.dart';
import 'package:immich_mobile/domain/utils/lightroom_target.dart';
import 'package:immich_mobile/domain/utils/made_by.dart';
import 'package:immich_mobile/domain/utils/photo_name.dart';
import 'package:immich_mobile/domain/utils/refresh_on_change.dart';
import 'package:immich_mobile/infrastructure/repositories/map.repository.dart';
import 'package:immich_mobile/infrastructure/repositories/personal_settings.repository.dart';
import 'package:immich_mobile/infrastructure/repositories/timeline.repository.drift.dart';
import 'package:intl/intl.dart';
import 'package:stream_transform/stream_transform.dart';

@DriftAccessor()
class TimelineRepository extends DatabaseAccessor<Drift> with $TimelineRepositoryMixin {
  TimelineRepository(super.attachedDatabase);

  Drift get _db => attachedDatabase;

  Stream<List<String>> watchTimelineUserIds(String userId) {
    final query = _db.partnerEntity.selectOnly()
      ..addColumns([_db.partnerEntity.sharedById])
      ..where(_db.partnerEntity.inTimeline.equals(true) & _db.partnerEntity.sharedWithId.equals(userId));

    return query
        .map((row) => row.read(_db.partnerEntity.sharedById)!)
        .watch()
        // Add current user ID to the list
        .map((users) => users..add(userId));
  }

  /// The main timeline. Its order is queried whole and kept, so that assets anywhere in it are found by id.
  TimelineQuery main(List<String> userIds, GroupAssetsBy groupBy) {
    if (groupBy == GroupAssetsBy.none || groupBy == GroupAssetsBy.auto) {
      throw UnsupportedError("$groupBy is not supported for the main timeline");
    }

    List<TileBucket>? order;
    Future<List<TileBucket>> queryOrder() async =>
        _tileBuckets(await _mergedTiles(userIds).get(), byMonth: groupBy == GroupAssetsBy.month);

    return (
      bucketSource: () => refreshOnChange(
        changes: _db.tableUpdates(
          TableUpdateQuery.onAllTables([
            _db.remoteAssetEntity,
            _db.stackEntity,
            _db.localAssetEntity,
            _db.localAlbumAssetEntity,
            _db.localAlbumEntity,
          ]),
        ),
        fetch: () async => order = await queryOrder(),
      ),
      assetSource: (offset, count) async => _tileAssets(_tilesIn(order ?? await queryOrder(), offset, count)),
      origin: TimelineOrigin.main,
    );
  }

  Selectable<MergedTilesResult> _mergedTiles(List<String> userIds, {String? shot}) {
    final settings = PersonalSettingsRepository.current;
    return _db.mergedAssetDrift.mergedTiles(
      userIds: userIds,
      stackRawWithJpg: settings[PersonalSetting.stackRawWithJpg],
      stackExports: settings[PersonalSetting.stackLightroomExports],
      shot: shot,
      rawExtensions: rawExtensions.toList(),
    );
  }

  static List<TileBucket> _tileBuckets(List<MergedTilesResult> days, {required bool byMonth}) => [
    for (final group in days.splitBetween(
      (a, b) => !byMonth || a.groupDate!.substring(0, 7) != b.groupDate!.substring(0, 7),
    ))
      TileBucket(
        date: DateTime.parse(byMonth ? '${group.first.groupDate!.substring(0, 7)}-01' : group.first.groupDate!),
        assetCount: group.fold(0, (count, day) => count + day.tileCount),
        lines: group.map((day) => day.tiles).join('\n'),
      ),
  ];

  static List<TileRef> _tilesIn(List<TileBucket> order, int offset, int count) {
    final tiles = <TileRef>[];
    var bucketStart = 0;
    for (final bucket in order) {
      final bucketEnd = bucketStart + bucket.assetCount;
      if (bucketStart >= offset + count) {
        break;
      }
      if (bucketEnd > offset) {
        tiles.addAll(
          bucket.tiles.getRange(max(0, offset - bucketStart), min(bucket.assetCount, offset + count - bucketStart)),
        );
      }
      bucketStart = bucketEnd;
    }
    return tiles;
  }

  /// The phone-side stack of [tile] until a server stack holds its files, [tile] first as a server stack lists its tile
  /// first; empty for any other. With stackLightroomExports, a shot with a Lightroom export on the phone stacks under
  /// its newest export, then older exports, the JPG and the RAW; else a Pixel RAW+JPEG shot stacks under its JPG.
  Future<List<BaseAsset>> phoneShotStack(List<String> userIds, BaseAsset tile) async {
    if (tile is RemoteAsset && tile.stackId != null) {
      return const [];
    }
    final settings = PersonalSettingsRepository.current;
    final stackExports = settings[PersonalSetting.stackLightroomExports];

    final isExport = stackExports && (await lightroomSavedTimes([tile]))[tile] != null;
    final shot = isExport ? await _shotTakenWith(userIds, tile.createdAt) : shotKey(tile.name);
    if (shot == null && !isExport) {
      return const [];
    }

    final shotTiles = [
      if (shot != null)
        for (final asset in await _tileAssets(_tilesOfShot(await _mergedTiles(userIds, shot: shot).get())))
          if (!(asset is RemoteAsset && asset.stackId != null)) asset,
    ];
    final tiles = [
      ...shotTiles,
      if (isExport)
        for (final asset in await _takenInSecondOf(userIds, tile.createdAt))
          if (!shotTiles.any(asset.refersToSameAsset)) asset,
    ];
    final savedTimes = stackExports ? await lightroomSavedTimes(tiles) : const <BaseAsset, DateTime>{};
    final exports = tiles.where(savedTimes.containsKey).sortedBy((asset) => savedTimes[asset]!).reversed.toList();
    final cameraFiles = tiles
        .where(
          (asset) =>
              !savedTimes.containsKey(asset) &&
              ((shot != null && shotKey(asset.name) == shot) ||
                  (isExport && _sameSecond(asset.createdAt, tile.createdAt))),
        )
        .toList();
    final top = cameraFiles.firstWhereOrNull((asset) => asset.name.startsWith('$shot.RAW-01.'));
    final raws = cameraFiles.where((asset) => isRawName(asset.name)).toList();

    final List<BaseAsset> stack;
    if (exports.isNotEmpty) {
      final others = cameraFiles.where((asset) => !identical(asset, top) && !isRawName(asset.name));
      stack = [...exports, ?top, ...others, ...raws];
    } else if (settings[PersonalSetting.stackRawWithJpg] && top != null && raws.isNotEmpty) {
      stack = [top, ...raws];
    } else {
      stack = const [];
    }
    final own = stack.length < 2 ? null : stack.firstWhereOrNull(tile.refersToSameAsset);
    return own == null ? const [] : [own, ...stack.where((asset) => !identical(asset, own))];
  }

  /// When Lightroom saved each of [assets] that it wrote, other than its RAW copies: by the phone's copy, or by when
  /// the file was uploaded for one no longer on the phone.
  Future<Map<BaseAsset, DateTime>> lightroomSavedTimes(List<BaseAsset> assets) async {
    final uploads = {
      for (final asset in assets)
        if (asset is RemoteAsset && isLightroomExport(name: asset.name, software: asset.software))
          asset: asset.uploadedAt ?? asset.updatedAt,
    };
    final localIds = assets.map((asset) => asset.localId).nonNulls.toSet();
    final checksums = assets.map((asset) => asset.checksum).nonNulls.toSet();
    if (localIds.isEmpty && checksums.isEmpty) {
      return const {};
    }

    final local = _db.localAssetEntity;
    final rows =
        await (local.select()
              ..where((row) => (row.id.isIn(localIds) | row.checksum.isIn(checksums)) & row.software.isNotValue('')))
            .get();
    final savedAt = {
      for (final row in rows)
        if (isLightroomExport(name: row.name, software: row.software)) ...{
          row.id: row.updatedAt,
          ?row.checksum: row.updatedAt,
        },
    };
    return {for (final asset in assets) asset: ?(savedAt[asset.localId] ?? savedAt[asset.checksum] ?? uploads[asset])};
  }

  static bool _sameSecond(DateTime a, DateTime b) =>
      a.millisecondsSinceEpoch ~/ 1000 == b.millisecondsSinceEpoch ~/ 1000;

  /// The server files of [userIds] taken in the second of [takenAt], every member of a server stack included, and the
  /// Lightroom exports on the phone taken then that have not been uploaded.
  Future<List<BaseAsset>> _takenInSecondOf(List<String> userIds, DateTime takenAt) async {
    final second = DateTime.fromMillisecondsSinceEpoch(takenAt.millisecondsSinceEpoch ~/ 1000 * 1000, isUtc: true);
    final next = second.add(const Duration(seconds: 1));
    final remote = _db.remoteAssetEntity;
    final onServer =
        await (remote.select()..where(
              (row) =>
                  row.ownerId.isIn(userIds) &
                  row.deletedAt.isNull() &
                  row.visibility.equalsValue(AssetVisibility.timeline) &
                  row.createdAt.isBiggerOrEqualValue(second) &
                  row.createdAt.isSmallerThanValue(next),
            ))
            .get();

    final local = _db.localAssetEntity;
    final onPhone =
        await (local.select()..where(
              (row) =>
                  row.createdAt.isBiggerOrEqualValue(second) &
                  row.createdAt.isSmallerThanValue(next) &
                  row.software.isNotValue(''),
            ))
            .get();
    final checksums = {for (final row in onPhone) ?row.checksum};
    final uploaded = checksums.isEmpty
        ? const <String>{}
        : (await (remote.selectOnly()
                    ..addColumns([remote.checksum])
                    ..where(remote.checksum.isIn(checksums) & remote.ownerId.isIn(userIds)))
                  .map((row) => row.read(remote.checksum)!)
                  .get())
              .toSet();
    return [
      for (final row in onServer) row.toDto(),
      for (final row in onPhone)
        if (isLightroomExport(name: row.name, software: row.software) && !uploaded.contains(row.checksum)) row.toDto(),
    ];
  }

  /// The shot a Lightroom export taken at [takenAt] was made from: the one whose RAW has that second, as Lightroom
  /// gives an export its RAW's capture time.
  Future<String?> _shotTakenWith(List<String> userIds, DateTime takenAt) async {
    final second = DateTime.fromMillisecondsSinceEpoch(takenAt.millisecondsSinceEpoch ~/ 1000 * 1000, isUtc: true);
    final next = second.add(const Duration(seconds: 1));
    final local = _db.localAssetEntity;
    final remote = _db.remoteAssetEntity;
    final names = [
      ...await (local.selectOnly()
            ..addColumns([local.name])
            ..where(local.createdAt.isBiggerOrEqualValue(second) & local.createdAt.isSmallerThanValue(next)))
          .map((row) => row.read(local.name)!)
          .get(),
      ...await (remote.selectOnly()
            ..addColumns([remote.name])
            ..where(
              remote.ownerId.isIn(userIds) &
                  remote.deletedAt.isNull() &
                  remote.createdAt.isBiggerOrEqualValue(second) &
                  remote.createdAt.isSmallerThanValue(next),
            ))
          .map((row) => row.read(remote.name)!)
          .get(),
    ];
    return names.where(isRawName).map(shotKey).nonNulls.firstOrNull;
  }

  /// The thumbnails to keep on the phone for the timeline of [userIds] and the faces of people, as
  /// ThumbnailStoreApi.want takes them, and again [settle] after each change to the library.
  Stream<String> watchThumbnailsToStore(List<String> userIds, {required Duration settle}) => refreshOnChange(
    changes: _db.tableUpdates(
      TableUpdateQuery.onAllTables([
        _db.remoteAssetEntity,
        _db.localAssetEntity,
        _db.personEntity,
        _db.assetFaceEntity,
      ]),
    ),
    fetch: () async {
      await Future<void>.delayed(settle);
      final (photos, people) = await (
        _db.mergedAssetDrift.thumbnailsToStore(userIds: userIds).getSingle(),
        _db.peopleDatabaseRepository.getAll(),
      ).wait;
      return [
        ?photos,
        for (final Person(:id, :updatedAt) in people)
          if (updatedAt != null) '$id:face-${updatedAt.millisecondsSinceEpoch}:$_afterEveryPhoto',
      ].join('\n');
    },
  ).distinct();

  /// The seconds since the epoch at the end of year 9999.
  static const _afterEveryPhoto = 253402300799;

  static List<TileRef> _tilesOfShot(List<MergedTilesResult> days) => [
    for (final bucket in _tileBuckets(days, byMonth: false)) ...bucket.tiles,
  ];

  /// The assets behind [tiles], in their order; without any deleted since the order was queried.
  Future<List<BaseAsset>> _tileAssets(List<TileRef> tiles) async {
    final assets = await _db.mergedAssetDrift
        .tileAssets(
          remoteIds: [
            for (final tile in tiles)
              if (tile.onServer) tile.id,
          ],
          localIds: [
            for (final tile in tiles)
              if (!tile.onServer) tile.id,
          ],
        )
        .map(
          (row) => row.remoteId != null && row.ownerId != null
              ? RemoteAsset(
                  id: row.remoteId!,
                  localId: row.localId,
                  name: row.name,
                  ownerId: row.ownerId!,
                  checksum: row.checksum,
                  type: row.type,
                  createdAt: row.createdAt,
                  updatedAt: row.updatedAt,
                  uploadedAt: row.uploadedAt,
                  thumbHash: row.thumbHash,
                  width: row.width,
                  height: row.height,
                  isFavorite: row.isFavorite,
                  durationMs: row.durationMs,
                  livePhotoVideoId: row.livePhotoVideoId,
                  stackId: row.stackId,
                  isEdited: row.isEdited,
                  software: row.software,
                )
              : LocalAsset(
                  id: row.localId!,
                  remoteId: row.remoteId,
                  name: row.name,
                  checksum: row.checksum,
                  type: row.type,
                  createdAt: row.createdAt,
                  updatedAt: row.updatedAt,
                  width: row.width,
                  height: row.height,
                  isFavorite: row.isFavorite,
                  durationMs: row.durationMs,
                  orientation: row.orientation,
                  playbackStyle: AssetPlaybackStyle.values[row.playbackStyle],
                  cloudId: row.iCloudId,
                  latitude: row.latitude,
                  longitude: row.longitude,
                  adjustmentTime: row.adjustmentTime,
                  isEdited: row.isEdited,
                  software: row.software,
                ),
        )
        .get();
    final byTile = {for (final asset in assets) (asset is RemoteAsset, _idOf(asset)): asset};
    return [for (final tile in tiles) ?byTile[(tile.onServer, tile.id)]];
  }

  static String _idOf(BaseAsset asset) => asset is RemoteAsset ? asset.id : (asset as LocalAsset).id;

  TimelineQuery localAlbum(String albumId, GroupAssetsBy groupBy) => (
    bucketSource: () => _watchLocalAlbumBucket(albumId, groupBy: groupBy),
    assetSource: (offset, count) => _getLocalAlbumBucketAssets(albumId, offset: offset, count: count),
    origin: TimelineOrigin.localAlbum,
  );

  Stream<List<Bucket>> _watchLocalAlbumBucket(String albumId, {GroupAssetsBy groupBy = GroupAssetsBy.day}) {
    if (groupBy == GroupAssetsBy.none) {
      return _db.localAlbumAssetEntity
          .count(where: (row) => row.albumId.equals(albumId))
          .map(_generateBuckets)
          .watchSingle();
    }

    final assetCountExp = _db.localAssetEntity.id.count();
    final dateExp = _db.localAssetEntity.createdAt.dateFmt(groupBy, toLocal: true);

    final query =
        _db.localAssetEntity.selectOnly().join([
            innerJoin(
              _db.localAlbumAssetEntity,
              _db.localAlbumAssetEntity.assetId.equalsExp(_db.localAssetEntity.id),
              useColumns: false,
            ),
          ])
          ..addColumns([assetCountExp, dateExp])
          ..where(_db.localAlbumAssetEntity.albumId.equals(albumId))
          ..groupBy([dateExp])
          ..orderBy([OrderingTerm.desc(dateExp)]);

    return query.map((row) {
      final timeline = row.read(dateExp)!.truncateDate(groupBy);
      final assetCount = row.read(assetCountExp)!;
      return TimeBucket(date: timeline, assetCount: assetCount);
    }).watch();
  }

  Future<List<BaseAsset>> _getLocalAlbumBucketAssets(String albumId, {required int offset, required int count}) {
    final query =
        _db.localAssetEntity.select().join([
            innerJoin(
              _db.localAlbumAssetEntity,
              _db.localAlbumAssetEntity.assetId.equalsExp(_db.localAssetEntity.id),
              useColumns: false,
            ),
            leftOuterJoin(
              _db.remoteAssetEntity,
              _db.localAssetEntity.checksum.equalsExp(_db.remoteAssetEntity.checksum) &
                  _db.remoteAssetEntity.ownerId.isInQuery(
                    _db.selectOnly(_db.authUserEntity)
                      ..addColumns([_db.authUserEntity.id])
                      ..limit(1),
                  ),
              useColumns: false,
            ),
          ])
          ..addColumns([_db.remoteAssetEntity.id])
          ..where(_db.localAlbumAssetEntity.albumId.equals(albumId))
          ..orderBy([OrderingTerm.desc(_db.localAssetEntity.createdAt)])
          ..limit(count, offset: offset);

    return query
        .map((row) => row.readTable(_db.localAssetEntity).toDto(remoteId: row.read(_db.remoteAssetEntity.id)))
        .get();
  }

  TimelineQuery remoteAlbum(String albumId, GroupAssetsBy groupBy) => (
    bucketSource: () => _watchRemoteAlbumBucket(albumId, groupBy: groupBy),
    assetSource: (offset, count) =>
        _getRemoteAlbumBucketAssets(albumId, groupBy: groupBy, offset: offset, count: count),
    origin: TimelineOrigin.remoteAlbum,
  );

  Stream<List<Bucket>> _watchRemoteAlbumBucket(String albumId, {GroupAssetsBy groupBy = GroupAssetsBy.day}) {
    if (groupBy == GroupAssetsBy.none) {
      return _db.remoteAlbumAssetEntity
          .count(where: (row) => row.albumId.equals(albumId))
          .map(_generateBuckets)
          .watch()
          .map((results) => results.isNotEmpty ? results.first : const <Bucket>[])
          .handleError((error) => const <Bucket>[]);
    }

    return (_db.remoteAlbumEntity.select()..where((row) => row.id.equals(albumId)))
        .watch()
        .switchMap((albums) {
          if (albums.isEmpty) {
            return Stream.value(const <Bucket>[]);
          }

          final album = albums.first;
          final isAscending = album.order == AlbumAssetOrder.asc;
          final assetCountExp = _db.remoteAssetEntity.id.count();
          final dateExp = _db.remoteAssetEntity.effectiveCreatedAt(groupBy);

          final query = _db.remoteAssetEntity.selectOnly()
            ..addColumns([assetCountExp, dateExp])
            ..join([
              innerJoin(
                _db.remoteAlbumAssetEntity,
                _db.remoteAlbumAssetEntity.assetId.equalsExp(_db.remoteAssetEntity.id),
                useColumns: false,
              ),
            ])
            ..where(_db.remoteAssetEntity.deletedAt.isNull() & _db.remoteAlbumAssetEntity.albumId.equals(albumId))
            ..groupBy([dateExp]);

          if (isAscending) {
            query.orderBy([OrderingTerm.asc(dateExp)]);
          } else {
            query.orderBy([OrderingTerm.desc(dateExp)]);
          }

          return query.map((row) {
            final timeline = row.read(dateExp)!.truncateDate(groupBy);
            final assetCount = row.read(assetCountExp)!;
            return TimeBucket(date: timeline, assetCount: assetCount);
          }).watch();
        })
        // If there's an error (e.g., album was deleted), return empty buckets
        .handleError((error) => const <Bucket>[]);
  }

  Future<List<BaseAsset>> _getRemoteAlbumBucketAssets(
    String albumId, {
    required int offset,
    required int count,
    GroupAssetsBy groupBy = GroupAssetsBy.day,
  }) async {
    final albumData = await (_db.remoteAlbumEntity.select()..where((row) => row.id.equals(albumId))).getSingleOrNull();

    // If album doesn't exist (was deleted), return empty list
    if (albumData == null) {
      return const <BaseAsset>[];
    }

    final isAscending = albumData.order == AlbumAssetOrder.asc;

    // Correlated subquery picks the first matching local asset by checksum,
    // avoiding fan-out when the same photo exists in multiple device albums (#23273).
    final localId = subqueryExpression<String>(
      _db.localAssetEntity.selectOnly()
        ..addColumns([_db.localAssetEntity.id])
        ..where(_db.localAssetEntity.checksum.equalsExp(_db.remoteAssetEntity.checksum))
        ..limit(1),
    );

    final query = _db.remoteAssetEntity.select().addColumns([localId]).join([
      innerJoin(
        _db.remoteAlbumAssetEntity,
        _db.remoteAlbumAssetEntity.assetId.equalsExp(_db.remoteAssetEntity.id),
        useColumns: false,
      ),
    ])..where(_db.remoteAssetEntity.deletedAt.isNull() & _db.remoteAlbumAssetEntity.albumId.equals(albumId));

    query.orderBy(
      _assetDateOrder(groupBy, ascending: isAscending).map((order) => order(_db.remoteAssetEntity)).toList(),
    );

    query.limit(count, offset: offset);

    return query.map((row) => row.readTable(_db.remoteAssetEntity).toDto(localId: row.read(localId))).get();
  }

  TimelineQuery fromAssets(List<BaseAsset> assets, TimelineOrigin origin) => (
    bucketSource: () => Stream.value(_generateBuckets(assets.length)),
    assetSource: (offset, count) => Future.value(assets.skip(offset).take(count).toList(growable: false)),
    origin: origin,
  );

  TimelineQuery fromAssetStream(
    List<BaseAsset> Function() getAssets,
    List<Bucket> Function() getBuckets,
    Stream<void> changes,
    TimelineOrigin origin,
  ) => (
    bucketSource: () async* {
      yield getBuckets();
      yield* changes.map((_) => getBuckets());
    },
    assetSource: (offset, count) {
      final assets = getAssets();
      return Future.value(assets.skip(offset).take(count).toList(growable: false));
    },
    origin: origin,
  );

  TimelineQuery fromAssetsWithBuckets(List<BaseAsset> assets, TimelineOrigin origin) {
    // Sort assets by date descending and group by day
    final sorted = List<BaseAsset>.from(assets)..sort((a, b) => b.createdAt.compareTo(a.createdAt));
    final Map<DateTime, int> bucketCounts = {};
    for (final asset in sorted) {
      final localTime = asset.createdAt.toLocal();
      final date = DateTime(localTime.year, localTime.month, localTime.day);
      bucketCounts[date] = (bucketCounts[date] ?? 0) + 1;
    }

    final buckets = bucketCounts.entries.map((e) => TimeBucket(date: e.key, assetCount: e.value)).toList();

    return (
      bucketSource: () => Stream.value(buckets),
      assetSource: (offset, count) => Future.value(sorted.skip(offset).take(count).toList(growable: false)),
      origin: origin,
    );
  }

  TimelineQuery remote(String ownerId, GroupAssetsBy groupBy) => _remoteQueryBuilder(
    filter: (row) =>
        row.deletedAt.isNull() & row.visibility.equalsValue(AssetVisibility.timeline) & row.ownerId.equals(ownerId),
    groupBy: groupBy,
    origin: TimelineOrigin.remoteAssets,
  );

  TimelineQuery recentlyAdded(String userId, GroupAssetsBy groupBy) => _remoteQueryBuilder(
    filter: (row) =>
        row.uploadedAt.isNotNull() &
        row.deletedAt.isNull() &
        row.ownerId.equals(userId) &
        (row.visibility.equalsValue(AssetVisibility.timeline) | row.visibility.equalsValue(AssetVisibility.archive)),
    origin: TimelineOrigin.recentlyAdded,
    groupBy: groupBy,
    sortBy: SortAssetsBy.uploaded,
  );

  TimelineQuery favorite(String userId, GroupAssetsBy groupBy) => _remoteQueryBuilder(
    filter: (row) =>
        row.deletedAt.isNull() &
        row.isFavorite.equals(true) &
        row.ownerId.equals(userId) &
        (row.visibility.equalsValue(AssetVisibility.timeline) | row.visibility.equalsValue(AssetVisibility.archive)),
    groupBy: groupBy,
    origin: TimelineOrigin.favorite,
  );

  TimelineQuery trash(String userId, GroupAssetsBy groupBy) => _remoteQueryBuilder(
    filter: (row) => row.deletedAt.isNotNull() & row.ownerId.equals(userId),
    groupBy: groupBy,
    origin: TimelineOrigin.trash,
    joinLocal: true,
  );

  TimelineQuery archived(String userId, GroupAssetsBy groupBy) => _remoteQueryBuilder(
    filter: (row) =>
        row.deletedAt.isNull() & row.ownerId.equals(userId) & row.visibility.equalsValue(AssetVisibility.archive),
    groupBy: groupBy,
    origin: TimelineOrigin.archive,
    joinLocal: true,
  );

  /// The locked folder as [view] shows it; [groupDatesBy] is the span of each date group.
  TimelineQuery locked(String userId, GroupAssetsBy groupDatesBy, {LockedView view = const LockedView()}) {
    final asset = _db.remoteAssetEntity;
    final exif = _db.remoteExifEntity;
    final kind = asset.lockedKind;
    final groupBy = view.group == LockedGroup.date ? groupDatesBy : GroupAssetsBy.none;
    final addedAt = coalesce([asset.uploadedAt, asset.createdAt]);

    Expression<Object>? group;
    if (view.group == LockedGroup.kind) {
      group = kind;
    } else if (groupBy != GroupAssetsBy.none) {
      group = view.sort == LockedSort.recentlyAdded
          ? addedAt.dateFmt(groupBy, toLocal: true)
          : asset.effectiveCreatedAt(groupBy);
    }

    final filter =
        asset.deletedAt.isNull() &
        asset.visibility.equalsValue(AssetVisibility.locked) &
        asset.ownerId.equals(userId) &
        (view.kinds.isEmpty ? const Constant(true) : kind.isIn(view.kinds.map((kind) => kind.index))) &
        (view.onlyFavorites ? asset.isFavorite.equals(true) : const Constant(true));

    Stream<List<Bucket>> watchBuckets() {
      final count = asset.id.count();
      final query = asset.selectOnly()
        ..addColumns([count, ?group])
        ..where(filter);
      if (group == null) {
        return query.map((row) => _generateBuckets(row.read(count)!)).watchSingle();
      }
      query
        ..groupBy([group])
        ..orderBy([view.group == LockedGroup.kind ? OrderingTerm.asc(group) : OrderingTerm.desc(group)]);
      return query.map((row) {
        final assetCount = row.read(count)!;
        final value = row.read(group!)!;
        return value is int
            ? LockedKindBucket(kind: LockedKind.values[value], assetCount: assetCount)
            : TimeBucket(date: (value as String).truncateDate(groupBy), assetCount: assetCount);
      }).watch();
    }

    Future<List<BaseAsset>> getAssets(int offset, int count) {
      final query =
          asset.select().join([
              if (view.sort == LockedSort.largest)
                leftOuterJoin(exif, exif.assetId.equalsExp(asset.id), useColumns: false),
            ])
            ..where(filter)
            ..orderBy([
              if (group != null) view.group == LockedGroup.kind ? OrderingTerm.asc(group) : OrderingTerm.desc(group),
              switch (view.sort) {
                LockedSort.newest => OrderingTerm.desc(asset.createdAt),
                LockedSort.recentlyAdded => OrderingTerm.desc(addedAt),
                LockedSort.longest => OrderingTerm.desc(asset.durationMs, nulls: NullsOrder.last),
                LockedSort.largest => OrderingTerm.desc(exif.fileSize, nulls: NullsOrder.last),
                LockedSort.shuffle => OrderingTerm.asc(asset.shuffled(view.seed)),
              },
              OrderingTerm.desc(asset.createdAt),
              OrderingTerm.asc(asset.id),
            ])
            ..limit(count, offset: offset);
      return query.map((row) => row.readTable(asset).toDto()).get();
    }

    return (bucketSource: watchBuckets, assetSource: getAssets, origin: TimelineOrigin.lockedFolder);
  }

  TimelineQuery video(String userId, GroupAssetsBy groupBy) => _remoteQueryBuilder(
    filter: (row) =>
        row.deletedAt.isNull() &
        row.type.equalsValue(AssetType.video) &
        row.visibility.equalsValue(AssetVisibility.timeline) &
        row.ownerId.equals(userId),
    origin: TimelineOrigin.video,
    groupBy: groupBy,
  );

  TimelineQuery place(String place, GroupAssetsBy groupBy) => (
    bucketSource: () => _watchPlaceBucket(place, groupBy: groupBy),
    assetSource: (offset, count) => _getPlaceBucketAssets(place, groupBy: groupBy, offset: offset, count: count),
    origin: TimelineOrigin.place,
  );

  TimelineQuery person(String userId, String personId, GroupAssetsBy groupBy) => (
    bucketSource: () => _watchPersonBucket(userId, personId, groupBy: groupBy),
    assetSource: (offset, count) =>
        _getPersonBucketAssets(userId, personId, groupBy: groupBy, offset: offset, count: count),
    origin: TimelineOrigin.person,
  );

  Stream<List<Bucket>> _watchPlaceBucket(String place, {GroupAssetsBy groupBy = GroupAssetsBy.day}) {
    if (groupBy == GroupAssetsBy.none) {
      // TODO: implement GroupAssetBy for place
      throw UnsupportedError("GroupAssetsBy.none is not supported for watchPlaceBucket");
    }

    final assetCountExp = _db.remoteAssetEntity.id.count();
    final dateExp = _db.remoteAssetEntity.effectiveCreatedAt(groupBy);

    final query = _db.remoteAssetEntity.selectOnly()
      ..addColumns([assetCountExp, dateExp])
      ..join([
        innerJoin(
          _db.remoteExifEntity,
          _db.remoteExifEntity.assetId.equalsExp(_db.remoteAssetEntity.id),
          useColumns: false,
        ),
      ])
      ..where(
        _db.remoteExifEntity.city.equals(place) &
            _db.remoteAssetEntity.deletedAt.isNull() &
            _db.remoteAssetEntity.visibility.equalsValue(AssetVisibility.timeline),
      )
      ..groupBy([dateExp])
      ..orderBy([OrderingTerm.desc(dateExp)]);

    return query.map((row) {
      final timeline = row.read(dateExp)!.truncateDate(groupBy);
      final assetCount = row.read(assetCountExp)!;
      return TimeBucket(date: timeline, assetCount: assetCount);
    }).watch();
  }

  Future<List<BaseAsset>> _getPlaceBucketAssets(
    String place, {
    required int offset,
    required int count,
    GroupAssetsBy groupBy = GroupAssetsBy.day,
  }) {
    final query =
        _db.remoteAssetEntity.select().join([
            innerJoin(
              _db.remoteExifEntity,
              _db.remoteExifEntity.assetId.equalsExp(_db.remoteAssetEntity.id),
              useColumns: false,
            ),
          ])
          ..where(
            _db.remoteAssetEntity.deletedAt.isNull() &
                _db.remoteAssetEntity.visibility.equalsValue(AssetVisibility.timeline) &
                _db.remoteExifEntity.city.equals(place),
          )
          ..orderBy(_assetDateOrder(groupBy).map((order) => order(_db.remoteAssetEntity)).toList())
          ..limit(count, offset: offset);
    return query.map((row) => row.readTable(_db.remoteAssetEntity).toDto()).get();
  }

  Expression<bool> _personAssetFilter(String userId, String personId) {
    final faceAssetIds = _db.assetFaceEntity.selectOnly()
      ..addColumns([_db.assetFaceEntity.assetId])
      ..where(
        _db.assetFaceEntity.personId.equals(personId) &
            _db.assetFaceEntity.isVisible.equals(true) &
            _db.assetFaceEntity.deletedAt.isNull(),
      );
    final partnerIds = _db.partnerEntity.selectOnly()
      ..addColumns([_db.partnerEntity.sharedById])
      ..where(_db.partnerEntity.sharedWithId.equals(userId));
    final albumAssetIds = _db.remoteAlbumAssetEntity.selectOnly()..addColumns([_db.remoteAlbumAssetEntity.assetId]);
    return _db.remoteAssetEntity.id.isInQuery(faceAssetIds) &
        (_db.remoteAssetEntity.ownerId.equals(userId) |
            _db.remoteAssetEntity.ownerId.isInQuery(partnerIds) |
            _db.remoteAssetEntity.id.isInQuery(albumAssetIds)) &
        _db.remoteAssetEntity.deletedAt.isNull() &
        _db.remoteAssetEntity.visibility.equalsValue(AssetVisibility.timeline);
  }

  Stream<List<Bucket>> _watchPersonBucket(String userId, String personId, {GroupAssetsBy groupBy = GroupAssetsBy.day}) {
    if (groupBy == GroupAssetsBy.none) {
      final query = _db.remoteAssetEntity.selectOnly()
        ..addColumns([_db.remoteAssetEntity.id.count()])
        ..where(_personAssetFilter(userId, personId));

      return query.map((row) {
        final count = row.read(_db.remoteAssetEntity.id.count())!;
        return _generateBuckets(count);
      }).watchSingle();
    }

    final assetCountExp = _db.remoteAssetEntity.id.count();
    final dateExp = _db.remoteAssetEntity.effectiveCreatedAt(groupBy);

    final query = _db.remoteAssetEntity.selectOnly()
      ..addColumns([assetCountExp, dateExp])
      ..where(_personAssetFilter(userId, personId))
      ..groupBy([dateExp])
      ..orderBy([OrderingTerm.desc(dateExp)]);

    return query.map((row) {
      final timeline = row.read(dateExp)!.truncateDate(groupBy);
      final assetCount = row.read(assetCountExp)!;
      return TimeBucket(date: timeline, assetCount: assetCount);
    }).watch();
  }

  Future<List<BaseAsset>> _getPersonBucketAssets(
    String userId,
    String personId, {
    required int offset,
    required int count,
    GroupAssetsBy groupBy = GroupAssetsBy.day,
  }) {
    final query = _db.remoteAssetEntity.select()
      ..where((_) => _personAssetFilter(userId, personId))
      ..orderBy(_assetDateOrder(groupBy))
      ..limit(count, offset: offset);

    return query.map((row) => row.toDto()).get();
  }

  /// Creates a geographic map query that can dynamically filter on changing [TimelineMapOptions]
  /// (most notably the active map bounds)
  TimelineQuery geographicMap(
    List<String> userIds,
    TimelineMapOptions Function() currentOptions,
    Stream<TimelineMapOptions> optionsStream,
    GroupAssetsBy groupBy,
  ) => (
    bucketSource: () => Stream.value(currentOptions())
        .followedBy(optionsStream)
        .switchMap(
          // Any error would kill the stream for all options; make sure the stream stays alive
          (options) => _watchMapBucket(userIds, options, groupBy: groupBy).handleError((_) {}),
        ),
    assetSource: (offset, count) => _getMapBucketAssets(userIds, currentOptions(), offset: offset, count: count),
    origin: TimelineOrigin.map,
  );

  Stream<List<Bucket>> _watchMapBucket(
    List<String> userId,
    TimelineMapOptions options, {
    GroupAssetsBy groupBy = GroupAssetsBy.day,
  }) {
    if (groupBy == GroupAssetsBy.none) {
      // TODO: Support GroupAssetsBy.none
      throw UnsupportedError("GroupAssetsBy.none is not supported for _watchMapBucket");
    }

    final assetCountExp = _db.remoteAssetEntity.id.count();
    final dateExp = _db.remoteAssetEntity.effectiveCreatedAt(groupBy);

    final query = _db.remoteAssetEntity.selectOnly()
      ..addColumns([assetCountExp, dateExp])
      ..join([
        innerJoin(
          _db.remoteExifEntity,
          _db.remoteExifEntity.assetId.equalsExp(_db.remoteAssetEntity.id),
          useColumns: false,
        ),
      ])
      ..where(
        _db.remoteAssetEntity.ownerId.isIn(userId) &
            _db.remoteExifEntity.inBounds(options.bounds) &
            _db.remoteAssetEntity.visibility.isIn([
              AssetVisibility.timeline.index,
              if (options.includeArchived) AssetVisibility.archive.index,
            ]) &
            _db.remoteAssetEntity.deletedAt.isNull(),
      )
      ..groupBy([dateExp])
      ..orderBy([OrderingTerm.desc(dateExp)]);

    if (options.onlyFavorites) {
      query.where(_db.remoteAssetEntity.isFavorite.equals(true));
    }

    final timeRange = options.timeRange;

    final hasCustomRange = timeRange.from != null || timeRange.to != null;

    if (hasCustomRange) {
      if (timeRange.from != null) {
        query.where(_db.remoteAssetEntity.createdAt.isBiggerOrEqualValue(timeRange.from!));
      }

      if (timeRange.to != null) {
        query.where(_db.remoteAssetEntity.createdAt.isSmallerOrEqualValue(timeRange.to!));
      }
    } else if (options.relativeDays > 0) {
      final cutoffDate = DateTime.now().toUtc().subtract(Duration(days: options.relativeDays));

      query.where(_db.remoteAssetEntity.createdAt.isBiggerOrEqualValue(cutoffDate));
    }

    return query.map((row) {
      final timeline = row.read(dateExp)!.truncateDate(groupBy);
      final assetCount = row.read(assetCountExp)!;
      return TimeBucket(date: timeline, assetCount: assetCount);
    }).watch();
  }

  Future<List<BaseAsset>> _getMapBucketAssets(
    List<String> userId,
    TimelineMapOptions options, {
    required int offset,
    required int count,
  }) {
    final query =
        _db.remoteAssetEntity.select().join([
            innerJoin(
              _db.remoteExifEntity,
              _db.remoteExifEntity.assetId.equalsExp(_db.remoteAssetEntity.id),
              useColumns: false,
            ),
          ])
          ..where(
            _db.remoteAssetEntity.ownerId.isIn(userId) &
                _db.remoteExifEntity.inBounds(options.bounds) &
                _db.remoteAssetEntity.visibility.isIn([
                  AssetVisibility.timeline.index,
                  if (options.includeArchived) AssetVisibility.archive.index,
                ]) &
                _db.remoteAssetEntity.deletedAt.isNull(),
          )
          ..orderBy([OrderingTerm.desc(_db.remoteAssetEntity.createdAt)])
          ..limit(count, offset: offset);

    if (options.onlyFavorites) {
      query.where(_db.remoteAssetEntity.isFavorite.equals(true));
    }

    final timeRange = options.timeRange;

    final hasCustomRange = timeRange.from != null || timeRange.to != null;

    if (hasCustomRange) {
      if (timeRange.from != null) {
        query.where(_db.remoteAssetEntity.createdAt.isBiggerOrEqualValue(timeRange.from!));
      }

      if (timeRange.to != null) {
        query.where(_db.remoteAssetEntity.createdAt.isSmallerOrEqualValue(timeRange.to!));
      }
    } else if (options.relativeDays > 0) {
      final cutoffDate = DateTime.now().toUtc().subtract(Duration(days: options.relativeDays));

      query.where(_db.remoteAssetEntity.createdAt.isBiggerOrEqualValue(cutoffDate));
    }

    return query.map((row) => row.readTable(_db.remoteAssetEntity).toDto()).get();
  }

  @pragma('vm:prefer-inline')
  TimelineQuery _remoteQueryBuilder({
    required Expression<bool> Function($RemoteAssetEntityTable row) filter,
    required TimelineOrigin origin,
    GroupAssetsBy groupBy = GroupAssetsBy.day,
    bool joinLocal = false,
    SortAssetsBy sortBy = SortAssetsBy.taken,
  }) {
    return (
      bucketSource: () => _watchRemoteBucket(filter: filter, groupBy: groupBy, sortBy: sortBy),
      assetSource: (offset, count) =>
          _getRemoteAssets(filter: filter, offset: offset, count: count, joinLocal: joinLocal, sortBy: sortBy),
      origin: origin,
    );
  }

  Stream<List<Bucket>> _watchRemoteBucket({
    required Expression<bool> Function($RemoteAssetEntityTable row) filter,
    GroupAssetsBy groupBy = GroupAssetsBy.day,
    SortAssetsBy sortBy = SortAssetsBy.taken,
  }) {
    if (groupBy == GroupAssetsBy.none) {
      final query = _db.remoteAssetEntity.count(where: filter);
      return query.map(_generateBuckets).watchSingle();
    }

    final assetCountExp = _db.remoteAssetEntity.id.count();
    final dateExp = _db.remoteAssetEntity.effectiveCreatedAt(groupBy, sortBy: sortBy);

    final query = _db.remoteAssetEntity.selectOnly()
      ..addColumns([assetCountExp, dateExp])
      ..where(filter(_db.remoteAssetEntity))
      ..groupBy([dateExp])
      ..orderBy([OrderingTerm.desc(dateExp)]);

    return query.map((row) {
      final timeline = row.read(dateExp)!.truncateDate(groupBy);
      final assetCount = row.read(assetCountExp)!;
      return TimeBucket(date: timeline, assetCount: assetCount);
    }).watch();
  }

  @pragma('vm:prefer-inline')
  Future<List<BaseAsset>> _getRemoteAssets({
    required Expression<bool> Function($RemoteAssetEntityTable row) filter,
    required int offset,
    required int count,
    bool joinLocal = false,
    SortAssetsBy sortBy = SortAssetsBy.taken,
  }) {
    if (joinLocal) {
      final query =
          _db.remoteAssetEntity.select().join([
              leftOuterJoin(
                _db.localAssetEntity,
                _db.remoteAssetEntity.checksum.equalsExp(_db.localAssetEntity.checksum),
                useColumns: false,
              ),
            ])
            ..addColumns([_db.localAssetEntity.id])
            ..where(filter(_db.remoteAssetEntity))
            ..orderBy([
              OrderingTerm.desc(
                sortBy == SortAssetsBy.uploaded ? _db.remoteAssetEntity.uploadedAt : _db.remoteAssetEntity.createdAt,
              ),
            ])
            ..limit(count, offset: offset);

      return query
          .map((row) => row.readTable(_db.remoteAssetEntity).toDto(localId: row.read(_db.localAssetEntity.id)))
          .get();
    } else {
      final query = _db.remoteAssetEntity.select()
        ..where(filter)
        ..orderBy([(row) => OrderingTerm.desc(sortBy == SortAssetsBy.uploaded ? row.uploadedAt : row.createdAt)])
        ..limit(count, offset: offset);

      return query.map((row) => row.toDto()).get();
    }
  }
}

List<Bucket> _generateBuckets(int count) => count == 0 ? const [] : [Bucket(assetCount: count)];

List<OrderingTerm Function($RemoteAssetEntityTable)> _assetDateOrder(GroupAssetsBy groupBy, {bool ascending = false}) {
  OrderingTerm order(Expression<Object> exp) => ascending ? OrderingTerm.asc(exp) : OrderingTerm.desc(exp);
  return [
    if (groupBy != GroupAssetsBy.none) (row) => order(row.effectiveCreatedAt(groupBy)),
    (row) => order(row.createdAt),
  ];
}

extension on Expression<DateTime> {
  Expression<String> dateFmt(GroupAssetsBy groupBy, {bool toLocal = false}) {
    // DateTimes are stored in UTC, so we need to convert them to local time inside the query before formatting
    // to create the correct time bucket when toLocal is true
    // toLocal is false for remote assets where localDateTime is already in the correct timezone
    final localTimeExp = toLocal ? modify(const DateTimeModifier.localTime()) : this;
    return switch (groupBy) {
      GroupAssetsBy.day || GroupAssetsBy.auto => localTimeExp.date,
      GroupAssetsBy.month => localTimeExp.strftime("%Y-%m"),
      GroupAssetsBy.none => throw ArgumentError("GroupAssetsBy.none is not supported for date formatting"),
    };
  }
}

extension on $RemoteAssetEntityTable {
  Expression<String> effectiveCreatedAt(GroupAssetsBy groupBy, {SortAssetsBy sortBy = SortAssetsBy.taken}) {
    if (sortBy == SortAssetsBy.uploaded) {
      return uploadedAt.dateFmt(groupBy, toLocal: true);
    }

    return coalesce([localDateTime.dateFmt(groupBy), createdAt.dateFmt(groupBy, toLocal: true)]);
  }
}

extension on $RemoteAssetEntityTable {
  /// The index of the row's [LockedKind].
  Expression<int> get lockedKind => CaseWhenExpression(
    cases: [
      CaseWhen(
        type.equalsValue(AssetType.video) & durationMs.isBiggerOrEqualValue(LockedKind.longFrom.inMilliseconds),
        then: Constant(LockedKind.longVideo.index),
      ),
      CaseWhen(type.equalsValue(AssetType.video), then: Constant(LockedKind.shortVideo.index)),
      CaseWhen(
        type.equalsValue(AssetType.image) & durationMs.isBiggerThanValue(0) & livePhotoVideoId.isNull(),
        then: Constant(LockedKind.gif.index),
      ),
    ],
    orElse: Constant(LockedKind.photo.index),
  );

  /// A number that puts the rows in an order decided by [seed]. SQLite's own random() differs for each page read.
  Expression<int> shuffled(int seed) {
    const prime = 1000003;
    final random = Random(seed);
    // The end of a UUID is random, whichever version it is
    final sum = [
      for (var i = 1; i <= 12; i++) 'unicode(substr(id, -$i, 1)) * ${random.nextInt(prime - 1) + 1}',
    ].join(' + ');
    return CustomExpression('(($sum) % $prime)');
  }
}

extension on String {
  DateTime truncateDate(GroupAssetsBy groupBy) {
    final format = switch (groupBy) {
      GroupAssetsBy.day || GroupAssetsBy.auto => "y-M-d",
      GroupAssetsBy.month => "y-M",
      GroupAssetsBy.none => throw ArgumentError("GroupAssetsBy.none is not supported for date formatting"),
    };
    return DateFormat(format, 'en').parse(this);
  }
}
