import 'package:drift/drift.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/data/db/main/table/remote/asset.drift.dart';
import 'package:immich_mobile/data/db/main/table/remote/stack.drift.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/utils/photo_name.dart';
import 'package:immich_mobile/infrastructure/repositories/timeline.repository.dart';
import 'package:intl/date_symbol_data_local.dart';

import '../repository_context.dart';

void main() {
  late MediumRepositoryContext ctx;
  late TimelineRepository sut;
  late String userId;

  setUpAll(() async {
    await initializeDateFormatting();
  });

  setUp(() async {
    ctx = MediumRepositoryContext();
    sut = TimelineRepository(ctx.db);
    userId = (await ctx.newUser()).id;
  });

  tearDown(() async {
    await ctx.dispose();
  });

  Future<String> addRemote(String name, {String? stackId, DateTime? deletedAt}) async {
    final asset = await ctx.newRemoteAsset(ownerId: userId, stackId: stackId, deletedAt: deletedAt);
    await (ctx.db.update(
      ctx.db.remoteAssetEntity,
    )..where((row) => row.id.equals(asset.id))).write(RemoteAssetEntityCompanion(name: Value(name)));
    return asset.id;
  }

  Future<String> addStack(String stackId, List<String> names) async {
    final primaryId = await addRemote(names.first, stackId: stackId);
    for (final name in names.skip(1)) {
      await addRemote(name, stackId: stackId);
    }
    await ctx.db
        .into(ctx.db.stackEntity)
        .insert(StackEntityCompanion.insert(id: stackId, ownerId: userId, primaryAssetId: primaryId));
    return primaryId;
  }

  Future<Map<String, bool>> stackHasRawByTile() async {
    final assets = await sut.main([userId], .day).assetSource(0, 1000);
    return {
      for (final asset in assets)
        asset.remoteId ?? asset.localId!: switch (asset) {
          RemoteAsset() => asset.stackHasRaw,
          LocalAsset() => false,
        },
    };
  }

  test('only the top of a stack with a RAW member says so, and every stack stays one tile', () async {
    final withRaw = await addStack('with-raw', [
      'a.RAW-01.COVER.jpg',
      'a.RAW-02.ORIGINAL.dng',
      'a.RAW-02.ORIGINAL.jpg',
    ]);
    final twoRaws = await addStack('two-raws', ['b.jpg', 'b.dng', 'b.raf']);
    final withoutRaw = await addStack('without-raw', ['c.jpg', 'c (1).jpg', 'dng.jpg']);
    final rawTrashed = await addStack('raw-trashed', ['g.jpg', 'g (1).jpg']);
    await addRemote('g.dng', stackId: 'raw-trashed', deletedAt: DateTime(2025));
    final loneJpeg = await addRemote('d.jpg');
    final loneRaw = await addRemote('e.dng');
    await ctx.newLocalAlbum(id: 'album', backupSelection: .selected);
    final onDevice = await ctx.newLocalAsset(name: 'f.dng');
    await ctx.newLocalAlbumAsset(albumId: 'album', assetId: onDevice.id);

    expect(await stackHasRawByTile(), {
      withRaw: true,
      twoRaws: true,
      withoutRaw: false,
      rawTrashed: false,
      loneJpeg: false,
      loneRaw: false,
      onDevice.id: false,
    });

    final buckets = await sut.main([userId], .day).bucketSource().first;
    expect(buckets.fold(0, (count, bucket) => count + bucket.assetCount), 7);
  });

  test('the query and classifyPhotoName agree on what a RAW file is', () async {
    final names = [
      for (final extension in rawExtensions) ...['x.$extension', 'x.${extension.toUpperCase()}'],
      'x.jpg',
      'x.heic',
      'x.psd',
      'x.dng.xmp',
      'xdng',
    ];
    final primaries = {
      for (final (index, name) in names.indexed) await addStack('stack-$index', ['cover.jpg', name]): name,
    };

    final tiles = await stackHasRawByTile();

    expect(
      {for (final MapEntry(key: id, value: name) in primaries.entries) name: tiles[id]},
      {for (final name in names) name: classifyPhotoName(name).isRaw},
    );
  });
}
