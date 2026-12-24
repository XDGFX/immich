import 'package:drift/drift.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/data/db/main/table/remote/asset.drift.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';

import '../repository_context.dart';

void main() {
  late MediumRepositoryContext ctx;
  late String userId;
  final taken = DateTime.utc(2026, 4, 26, 10);
  final seconds = taken.millisecondsSinceEpoch ~/ 1000;

  setUp(() async {
    ctx = MediumRepositoryContext();
    userId = (await ctx.newUser()).id;
  });

  tearDown(() => ctx.dispose());

  Future<void> add(
    String id, {
    String thumbHash = 'hash',
    AssetVisibility? visibility,
    DateTime? deletedAt,
    bool? isEdited,
  }) => ctx.newRemoteAsset(
    id: id,
    ownerId: userId,
    checksum: 'checksum-$id',
    createdAt: taken,
    thumbHash: thumbHash,
    visibility: visibility,
    deletedAt: deletedAt,
    isEdited: isEdited,
  );

  Stream<String> thumbnails() =>
      ctx.db.timelineRepository.watchThumbnailsToStore([userId], settle: const Duration(milliseconds: 1));

  test('keeps the timeline photos that are only on the server, as asset, thumbhash and time taken', () async {
    await add('a');
    await add('b', thumbHash: 'other');
    await add('archived', visibility: .archive);
    await add('locked', visibility: .locked);
    await add('trashed', deletedAt: taken);
    await add('no-thumbhash');
    await (ctx.db.remoteAssetEntity.update()..where((row) => row.id.equals('no-thumbhash'))).write(
      const RemoteAssetEntityCompanion(thumbHash: Value(null)),
    );
    await add('on-phone');
    await ctx.newLocalAsset(checksum: 'checksum-on-phone');
    await add('edited-here', isEdited: true);
    await ctx.newLocalAsset(checksum: 'checksum-edited-here');

    expect((await thumbnails().first).split('\n'), [
      'a:hash:$seconds',
      'b:other:$seconds',
      'edited-here:hash:$seconds',
    ]);
  });

  test('stops keeping a photo once it is locked', () async {
    await add('a');
    await add('b');
    final seen = <String>[];
    final subscription = thumbnails().listen(seen.add);
    await pumpEventQueue();
    await Future<void>.delayed(const Duration(milliseconds: 100));

    await (ctx.db.remoteAssetEntity.update()..where((row) => row.id.equals('b'))).write(
      const RemoteAssetEntityCompanion(visibility: Value(.locked)),
    );
    await Future<void>.delayed(const Duration(milliseconds: 1300));
    await subscription.cancel();

    expect(seen, ['a:hash:$seconds\nb:hash:$seconds', 'a:hash:$seconds']);
  });
}
