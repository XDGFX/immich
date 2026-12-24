import 'package:drift/drift.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/data/db/main/table/remote/asset.drift.dart';
import 'package:immich_mobile/domain/models/timeline.model.dart';

import '../../medium/repository_context.dart';

void main() {
  late MediumRepositoryContext ctx;
  late String userId;

  setUp(() async {
    ctx = MediumRepositoryContext();
    userId = (await ctx.newUser()).id;
  });

  tearDown(() async {
    await ctx.dispose();
  });

  Future<void> addRemote(String id, {required DateTime createdAt, DateTime? localDateTime}) async {
    await ctx.newRemoteAsset(id: id, ownerId: userId, createdAt: createdAt, localDateTime: localDateTime);
  }

  Future<List<(String, DateTime)>> headerForEachAsset(GroupAssetsBy groupBy) async {
    final query = ctx.db.timelineRepository.main([userId], groupBy);
    final buckets = await query.bucketSource().first;
    final assets = await query.assetSource(0, 1000);

    final pairs = <(String, DateTime)>[];
    var offset = 0;
    for (final bucket in buckets.cast<TimeBucket>()) {
      for (final asset in assets.skip(offset).take(bucket.assetCount)) {
        pairs.add(((asset.remoteId ?? asset.localId)!, bucket.date));
      }
      offset += bucket.assetCount;
    }
    return pairs;
  }

  test('assets stay under their headers and deleting an asset removes its empty header', () async {
    await addRemote('asset-a', createdAt: DateTime(2026, 4, 26, 10));
    await addRemote('asset-b', createdAt: DateTime(2026, 4, 26, 12));
    await addRemote('ghost', createdAt: DateTime(2026, 4, 26, 11), localDateTime: DateTime.utc(2027, 3, 4, 12));

    expect(await headerForEachAsset(GroupAssetsBy.day), [
      ('ghost', DateTime(2027, 3, 4)),
      ('asset-b', DateTime(2026, 4, 26)),
      ('asset-a', DateTime(2026, 4, 26)),
    ]);

    await ctx.db.remoteAssetEntity.deleteWhere((row) => row.id.equals('ghost'));
    expect(await ctx.db.timelineRepository.main([userId], .day).bucketSource().first, [
      TimeBucket(date: DateTime(2026, 4, 26), assetCount: 2),
    ]);
  });

  test('same-day assets order by createdAt like the web timeline', () async {
    await addRemote(
      'shot-late-upload-early',
      createdAt: DateTime.utc(2026, 7, 24, 1),
      localDateTime: DateTime.utc(2026, 7, 24, 22),
    );
    await addRemote(
      'shot-early-upload-late',
      createdAt: DateTime.utc(2026, 7, 24, 15),
      localDateTime: DateTime.utc(2026, 7, 24, 8),
    );

    expect(await headerForEachAsset(GroupAssetsBy.day), [
      ('shot-early-upload-late', DateTime(2026, 7, 24)),
      ('shot-late-upload-early', DateTime(2026, 7, 24)),
    ]);
  });

  test('device only assets are interleaved with remote assets by the date shown', () async {
    await addRemote('remote', createdAt: DateTime.utc(2024, 4, 26, 3), localDateTime: DateTime.utc(2024, 4, 26, 10));
    await ctx.newLocalAlbum(id: 'album', backupSelection: .selected);
    await ctx.newLocalAsset(id: 'device', createdAt: DateTime(2024, 4, 26, 14));
    await ctx.newLocalAlbumAsset(albumId: 'album', assetId: 'device');
    await addRemote('older', createdAt: DateTime.utc(2024, 4, 25, 3), localDateTime: DateTime.utc(2024, 4, 25, 10));

    expect(await headerForEachAsset(GroupAssetsBy.day), [
      ('device', DateTime(2024, 4, 26)),
      ('remote', DateTime(2024, 4, 26)),
      ('older', DateTime(2024, 4, 25)),
    ]);
  });

  test('month grouping keeps every asset under its own month header', () async {
    await addRemote('may', createdAt: DateTime.utc(2024, 4, 30, 23), localDateTime: DateTime.utc(2024, 5, 1, 8));
    await addRemote('april', createdAt: DateTime.utc(2024, 5, 1, 1), localDateTime: DateTime.utc(2024, 4, 30, 20));

    expect(await headerForEachAsset(GroupAssetsBy.month), [('may', DateTime(2024, 5)), ('april', DateTime(2024, 4))]);
  });

  test('finds any tile by its place in the order, and gives its thumbhash before it is loaded', () async {
    for (var day = 1; day <= 9; day++) {
      await addRemote(
        'asset-$day',
        createdAt: DateTime.utc(2026, 4, day, 12),
        localDateTime: DateTime.utc(2026, 4, day, 12),
      );
    }
    await (ctx.db.remoteAssetEntity.update()..where((row) => row.id.equals('asset-3'))).write(
      const RemoteAssetEntityCompanion(thumbHash: Value('3PcNNYSFeXh/d3eld0iHZoZgVwh2')),
    );
    final query = ctx.db.timelineRepository.main([userId], .day);

    final buckets = await query.bucketSource().first;
    expect(buckets[6].thumbHashAt(0), '3PcNNYSFeXh/d3eld0iHZoZgVwh2');
    expect((await query.assetSource(5, 3)).map((asset) => asset.remoteId), ['asset-4', 'asset-3', 'asset-2']);
  });
}
