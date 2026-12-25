import 'package:async/async.dart';
import 'package:drift/drift.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/data/db/main/table/people/person.drift.dart';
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

  Future<PersonEntityData> addPerson(String id, {required List<String> photos, String name = '', bool? isHidden}) async {
    final person = await ctx.newPerson(id: id, ownerId: userId, name: name, isHidden: isHidden);
    for (final photo in photos) {
      await ctx.newFace(assetId: photo, personId: id);
    }
    return person;
  }

  test('keeps the faces of people the app lists, ahead of every photo', () async {
    await add('a');
    final sam = await addPerson('sam', photos: ['a'], name: 'Sam');
    await addPerson('hidden', photos: ['a'], name: 'Alex', isHidden: true);

    expect((await thumbnails().first).split('\n'), [
      'a:hash:$seconds',
      'sam:face-${sam.updatedAt.millisecondsSinceEpoch}:253402300799',
    ]);
  });

  test('stops keeping the face of a person once every photo of them is locked', () async {
    await add('a');
    await add('b');
    await addPerson('sam', photos: ['b'], name: 'Sam');
    expect(await thumbnails().first, contains('sam:'));

    await (ctx.db.remoteAssetEntity.update()..where((row) => row.id.equals('b'))).write(
      const RemoteAssetEntityCompanion(visibility: Value(.locked)),
    );
    expect(await thumbnails().first, 'a:hash:$seconds');
  });

  test('stops keeping a photo once it is locked', () async {
    await add('a');
    await add('b');
    final kept = StreamQueue(thumbnails());
    expect(await kept.next, 'a:hash:$seconds\nb:hash:$seconds');

    await (ctx.db.remoteAssetEntity.update()..where((row) => row.id.equals('b'))).write(
      const RemoteAssetEntityCompanion(visibility: Value(.locked)),
    );
    expect(await kept.next, 'a:hash:$seconds');
    await kept.cancel();
  });
}
