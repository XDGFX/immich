import 'package:async/async.dart';
import 'package:drift/drift.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/data/db/main/table/remote/asset.drift.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/infrastructure/repositories/remote_asset.repository.dart';

import '../repository_context.dart';

void main() {
  late MediumRepositoryContext ctx;
  late RemoteAssetRepository sut;

  setUp(() {
    ctx = MediumRepositoryContext();
    sut = RemoteAssetRepository(ctx.db);
  });

  tearDown(() async {
    await ctx.dispose();
  });

  group('getStackIds', () {
    test('gives the stack of each asked photo that is in one', () async {
      final user = await ctx.newUser();
      await ctx.newRemoteAsset(id: 'stacked', ownerId: user.id, stackId: 'stack');
      await ctx.newRemoteAsset(id: 'loose', ownerId: user.id);
      await ctx.newRemoteAsset(id: 'not-asked', ownerId: user.id, stackId: 'other-stack');

      expect(await sut.getStackIds(['stacked', 'loose', 'unknown']), {'stacked': 'stack'});
    });
  });

  group('getStackChildren', () {
    test('returns stack children from oldest to newest', () async {
      final user = await ctx.newUser();
      const stackId = 'stack';
      final primary = await ctx.newRemoteAsset(
        id: 'primary',
        ownerId: user.id,
        stackId: stackId,
        createdAt: DateTime(2026, 1, 2),
      );
      final beforePrimary = await ctx.newRemoteAsset(
        id: 'before-primary',
        ownerId: user.id,
        stackId: stackId,
        createdAt: DateTime(2026, 1, 1),
      );
      final afterPrimary = await ctx.newRemoteAsset(
        id: 'after-primary',
        ownerId: user.id,
        stackId: stackId,
        createdAt: DateTime(2026, 1, 3),
      );
      await ctx.newRemoteAsset(ownerId: user.id, stackId: 'other-stack');

      final primaryAsset = await sut.get(primary.id);
      final stack = await sut.getStackChildren(primaryAsset!);

      expect(stack.map((asset) => asset.id), [beforePrimary.id, afterPrimary.id]);
    });
  });

  group('getByChecksum', () {
    late String userId;

    setUp(() async {
      final user = await ctx.newUser();
      userId = user.id;
      await ctx.newAuthUser(id: userId);
    });

    test('returns all assets when a partner shares the checksum', () async {
      const checksum = 'shared-partner-checksum';
      final mine = await ctx.newRemoteAsset(ownerId: userId, checksum: checksum);
      final partner = await ctx.newUser();
      final theirs = await ctx.newRemoteAsset(ownerId: partner.id, checksum: checksum);

      final result = await sut.getAllDebugForChecksum(checksum);
      final mineResult = result.firstWhere((asset) => asset.id == mine.id);
      final theirResult = result.firstWhere((asset) => asset.id == theirs.id);

      expect(result, isNotEmpty);
      expect(mineResult.id, mine.id);
      expect(mineResult.ownerId, userId);

      expect(theirResult.id, theirs.id);
      expect(theirResult.ownerId, partner.id);
    });

    test('returns partner asset only if there is no matching user asset', () async {
      const checksum = 'partner-only';
      final partner = await ctx.newUser();
      final theirs = await ctx.newRemoteAsset(ownerId: partner.id, checksum: checksum);

      final result = await sut.getAllDebugForChecksum(checksum);

      expect(result.length, 1);
      expect(result[0].id, theirs.id);
    });

    test('returns the current user\'s asset', () async {
      const checksum = 'simple';
      final remote = await ctx.newRemoteAsset(ownerId: userId, checksum: checksum);

      final result = await sut.getAllDebugForChecksum(checksum);

      expect(result.length, 1);
      expect(result[0].id, remote.id);
    });
  });

  group('watchDeletedAssetIds', () {
    late String userId;

    setUp(() async {
      final user = await ctx.newUser();
      userId = user.id;
      await ctx.newAuthUser(id: userId);
    });

    test('hides trashed and archived assets but keeps matching and unsynced ones', () async {
      final timeline = await ctx.newRemoteAsset(ownerId: userId);
      final trashed = await ctx.newRemoteAsset(ownerId: userId, deletedAt: DateTime(2020));
      final archived = await ctx.newRemoteAsset(ownerId: userId, visibility: AssetVisibility.archive);

      final result = await sut.watchDeletedAssetIds([
        timeline.id,
        trashed.id,
        archived.id,
        'never-synced',
      ], AssetVisibility.timeline).first;

      expect(result, {trashed.id, archived.id});
    });

    test('hides assets not matching the requested visibility for archive searches', () async {
      final timeline = await ctx.newRemoteAsset(ownerId: userId);
      final archived = await ctx.newRemoteAsset(ownerId: userId, visibility: AssetVisibility.archive);

      final result = await sut.watchDeletedAssetIds([timeline.id, archived.id], AssetVisibility.archive).first;

      expect(result, {timeline.id});
    });

    test('emits when an asset is trashed and again when it is restored', () async {
      final asset = await ctx.newRemoteAsset(ownerId: userId);
      final queue = StreamQueue(sut.watchDeletedAssetIds([asset.id], AssetVisibility.timeline));

      expect(await queue.next, isEmpty);

      await sut.trash([asset.id]);
      expect(await queue.next, {asset.id});

      await sut.restoreTrash([asset.id]);
      expect(await queue.next, isEmpty);

      await queue.cancel();
    });
  });

  group('updateAssets', () {
    Future<String?> groupDate(String id) async =>
        (await (ctx.db.remoteAssetEntity.select()..where((row) => row.id.equals(id))).getSingle()).groupDate;

    test('a created_at edit moves group_date only for rows without local_date_time', () async {
      final user = await ctx.newUser();
      final withLocal = await ctx.newRemoteAsset(ownerId: user.id, localDateTime: DateTime.utc(2024, 1, 5, 12));
      final noLocal = await ctx.newRemoteAsset(ownerId: user.id, createdAt: DateTime.utc(2024, 1, 1, 12));
      final clearLocal = ctx.db.update(ctx.db.remoteAssetEntity)..where((row) => row.id.equals(noLocal.id));
      await clearLocal.write(const RemoteAssetEntityCompanion(localDateTime: Value(null)));

      await sut.updateAssets([withLocal.id, noLocal.id], createdAt: .some(DateTime.utc(2026, 7, 24, 12)));

      expect(await groupDate(withLocal.id), '2024-01-05');
      expect(await groupDate(noLocal.id), '2026-07-24');
    });

    test('a favorite edit leaves group_date alone', () async {
      final user = await ctx.newUser();
      final asset = await ctx.newRemoteAsset(ownerId: user.id, createdAt: DateTime.utc(2024, 1, 1, 12));
      final clearLocal = ctx.db.update(ctx.db.remoteAssetEntity)..where((row) => row.id.equals(asset.id));
      await clearLocal.write(const RemoteAssetEntityCompanion(localDateTime: Value(null)));

      await sut.updateAssets([asset.id], isFavorite: const .some(true));

      expect(await groupDate(asset.id), '2024-01-01');
    });
  });

  test('getUnstackedUploads returns my recent timeline photos that are in no stack', () async {
    final me = await ctx.newUser();
    await ctx.newAuthUser(id: me.id);
    final partner = await ctx.newUser();
    final since = DateTime.utc(2026, 12, 20);
    Future<void> upload(
      String id, {
      String? ownerId,
      Duration after = const Duration(hours: 1),
      String? stackId,
      AssetVisibility? visibility,
      DateTime? deletedAt,
      AssetType? type,
    }) async {
      await ctx.newRemoteAsset(
        id: id,
        ownerId: ownerId ?? me.id,
        stackId: stackId,
        visibility: visibility,
        deletedAt: deletedAt,
        type: type,
      );
      final row = ctx.db.update(ctx.db.remoteAssetEntity)..where((row) => row.id.equals(id));
      await row.write(RemoteAssetEntityCompanion(uploadedAt: Value(since.add(after))));
    }

    await upload('recent');
    await upload('old', after: const Duration(hours: -1));
    await upload('stacked', stackId: 'stack');
    await upload('archived', visibility: .archive);
    await upload('trashed', deletedAt: since);
    await upload('video', type: .video);
    await upload('theirs', ownerId: partner.id);

    expect((await sut.getUnstackedUploads(since)).map((asset) => asset.id), ['recent']);
  });

  group('getOwnedByNamePrefix', () {
    test(
      "returns my assets whose name starts with the prefix, leaving out trashed, hidden, locked and others' assets",
      () async {
        final me = await ctx.newUser();
        await ctx.newAuthUser(id: me.id);
        final partner = await ctx.newUser();
        const prefix = 'PXL_20261220_101010123.RAW-';

        await ctx.newRemoteAsset(id: 'raw', ownerId: me.id, name: '${prefix}02.ORIGINAL.dng');
        await ctx.newRemoteAsset(id: 'other-shot', ownerId: me.id, name: 'PXL_20261220_101010124.RAW-02.ORIGINAL.dng');
        await ctx.newRemoteAsset(id: 'wildcard', ownerId: me.id, name: 'PXLx20261220_101010123.RAW-02.ORIGINAL.dng');
        await ctx.newRemoteAsset(id: 'trashed', ownerId: me.id, name: '${prefix}01.jpg', deletedAt: DateTime(2026));
        await ctx.newRemoteAsset(id: 'locked', ownerId: me.id, name: '${prefix}01.jpg', visibility: .locked);
        await ctx.newRemoteAsset(id: 'motion-clip', ownerId: me.id, name: '${prefix}01.MP.mp4', visibility: .hidden);
        await ctx.newRemoteAsset(id: 'theirs', ownerId: partner.id, name: '${prefix}01.jpg');

        final assets = await sut.getOwnedByNamePrefix(prefix);

        expect(assets.map((asset) => asset.id), ['raw']);
      },
    );
  });
}
