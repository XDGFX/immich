import 'package:drift/drift.dart' show Value;
import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/data/db/main/table/remote/asset.drift.dart';
import 'package:immich_mobile/data/db/main/table/remote/exif.drift.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/locked_view.model.dart';
import 'package:immich_mobile/domain/models/timeline.model.dart';
import 'package:immich_mobile/infrastructure/repositories/timeline.repository.dart';
import 'package:intl/date_symbol_data_local.dart';

import '../repository_context.dart';

void main() {
  late MediumRepositoryContext ctx;
  late TimelineRepository sut;
  late String userId;

  setUpAll(initializeDateFormatting);

  setUp(() async {
    ctx = MediumRepositoryContext();
    sut = TimelineRepository(ctx.db);
    userId = (await ctx.newUser()).id;
  });

  tearDown(() => ctx.dispose());

  final longFrom = LockedKind.longFrom.inMilliseconds;

  Future<void> add(
    String name, {
    AssetType type = .image,
    int? durationMs,
    DateTime? takenAt,
    DateTime? addedAt,
    int? fileSize,
    bool isFavorite = false,
    String? livePhotoVideoId,
    AssetVisibility visibility = .locked,
  }) async {
    final asset = await ctx.newRemoteAsset(
      ownerId: userId,
      name: name,
      type: type,
      durationMs: durationMs,
      createdAt: takenAt ?? DateTime.utc(2024, 6, 15, 12),
      localDateTime: takenAt ?? DateTime.utc(2024, 6, 15, 12),
      isFavorite: isFavorite,
      livePhotoVideoId: livePhotoVideoId,
      visibility: visibility,
    );
    if (addedAt != null) {
      await (ctx.db.update(
        ctx.db.remoteAssetEntity,
      )..where((row) => row.id.equals(asset.id))).write(RemoteAssetEntityCompanion(uploadedAt: Value(addedAt)));
    }
    if (fileSize != null) {
      await ctx.db
          .into(ctx.db.remoteExifEntity)
          .insert(RemoteExifEntityCompanion.insert(assetId: asset.id, fileSize: Value(fileSize)));
    }
  }

  Future<List<String>> names(LockedView view, {int offset = 0, int count = 100}) async => [
    for (final asset in await sut.locked(userId, .month, view: view).assetSource(offset, count)) asset.name,
  ];

  Future<List<Bucket>> buckets(LockedView view) => sut.locked(userId, .month, view: view).bucketSource().first;

  Future<void> addOneOfEachKind() async {
    await add('photo');
    await add('live photo', durationMs: 2000, livePhotoVideoId: 'video');
    await add('short', type: .video, durationMs: longFrom - 1);
    await add('long', type: .video, durationMs: longFrom);
    await add('gif', durationMs: 900);
    await add('not locked', visibility: .timeline);
  }

  test('each kind shows only its own files, and no kind shows them all', () async {
    await addOneOfEachKind();

    for (final (kind, expected) in [
      (LockedKind.photo, {'photo', 'live photo'}),
      (LockedKind.shortVideo, {'short'}),
      (LockedKind.longVideo, {'long'}),
      (LockedKind.gif, {'gif'}),
    ]) {
      final view = const LockedView().toggleKind(kind);
      expect((await names(view)).toSet(), expected, reason: '$kind');
      expect((await buckets(view)).single.assetCount, expected.length, reason: '$kind');
    }
    expect((await names(const LockedView())).toSet(), {'photo', 'live photo', 'short', 'long', 'gif'});
    expect((await names(const LockedView(kinds: {.shortVideo, .longVideo}))).toSet(), {'short', 'long'});
  });

  test('favourites narrow the chosen kinds', () async {
    await add('liked photo', isFavorite: true);
    await add('liked gif', durationMs: 900, isFavorite: true);
    await add('other photo');

    expect((await names(const LockedView(onlyFavorites: true))).toSet(), {'liked photo', 'liked gif'});
    expect(await names(const LockedView(onlyFavorites: true, kinds: {.photo})), ['liked photo']);
  });

  test('sorts by date taken, date added, length and size, with unknown sizes last', () async {
    await add('a', type: .video, durationMs: 1000, takenAt: .utc(2024, 3), addedAt: .utc(2025, 1), fileSize: 50);
    await add('b', type: .video, durationMs: 3000, takenAt: .utc(2024, 1), addedAt: .utc(2025, 3), fileSize: 90);
    await add('c', type: .video, durationMs: 2000, takenAt: .utc(2024, 2), addedAt: .utc(2025, 2));

    for (final (sort, expected) in [
      (LockedSort.newest, ['a', 'c', 'b']),
      (LockedSort.recentlyAdded, ['b', 'c', 'a']),
      (LockedSort.longest, ['b', 'c', 'a']),
      (LockedSort.largest, ['b', 'a', 'c']),
    ]) {
      expect(await names(LockedView(sort: sort)), expected, reason: '$sort');
    }
  });

  test('date groups follow the date being sorted by, and hold the files listed under them', () async {
    await add('a', takenAt: .utc(2024, 3, 15), addedAt: .utc(2025, 1, 15));
    await add('b', takenAt: .utc(2024, 1, 15), addedAt: .utc(2025, 2, 15));
    await add('c', takenAt: .utc(2024, 1, 16), addedAt: .utc(2025, 1, 16));

    expect(await buckets(const LockedView()), [
      TimeBucket(date: DateTime(2024, 3), assetCount: 1),
      TimeBucket(date: DateTime(2024, 1), assetCount: 2),
    ]);
    expect(await buckets(const LockedView(sort: .recentlyAdded)), [
      TimeBucket(date: DateTime(2025, 2), assetCount: 1),
      TimeBucket(date: DateTime(2025, 1), assetCount: 2),
    ]);
  });

  test('type groups come in one order, with the sort applied inside each', () async {
    await add('short 1', type: .video, durationMs: 1000);
    await add('long 1', type: .video, durationMs: longFrom);
    await add('short 2', type: .video, durationMs: 2000);
    await add('long 2', type: .video, durationMs: longFrom * 2);
    await add('photo');
    const view = LockedView(group: .kind, sort: .longest);

    expect(await buckets(view), const [
      LockedKindBucket(kind: .photo, assetCount: 1),
      LockedKindBucket(kind: .shortVideo, assetCount: 2),
      LockedKindBucket(kind: .longVideo, assetCount: 2),
    ]);
    expect(await names(view), ['photo', 'short 2', 'short 1', 'long 2', 'long 1']);
  });

  test('a shuffle keeps its order from page to page, and another seed gives another order', () async {
    for (var i = 0; i < 40; i++) {
      await add('$i');
    }
    final first = await names(const LockedView(sort: .shuffle, seed: 1));
    final paged = [
      for (var offset = 0; offset < 40; offset += 10)
        ...await names(const LockedView(sort: .shuffle, seed: 1), offset: offset, count: 10),
    ];

    expect(paged, first);
    expect(first.toSet(), hasLength(40));
    expect(await names(const LockedView(sort: .shuffle, seed: 2)), isNot(first));
  });

  test('a sort that is not by date has no date groups', () async {
    await add('a', takenAt: .utc(2024, 3));
    await add('b', takenAt: .utc(2024, 1));

    expect(await buckets(const LockedView(sort: .largest)), const [Bucket(assetCount: 2)]);
  });
}
