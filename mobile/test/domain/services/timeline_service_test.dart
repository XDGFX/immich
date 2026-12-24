import 'dart:async';

import 'package:fake_async/fake_async.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/constants/constants.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/timeline.model.dart';
import 'package:immich_mobile/domain/services/timeline.service.dart';

import '../../fixtures/asset.stub.dart';

List<Bucket> _buckets(int count) => [TimeBucket(date: DateTime.utc(2026, 12, 20), assetCount: count)];

void main() {
  late StreamController<List<Bucket>> buckets;
  late Completer<List<BaseAsset>> assets;
  late TimelineService sut;

  setUp(() {
    buckets = StreamController.broadcast();
    assets = Completer();
    sut = TimelineService((
      bucketSource: () => buckets.stream,
      assetSource: (_, _) => assets.future,
      origin: TimelineOrigin.main,
    ));
  });

  tearDown(() async {
    await sut.dispose();
    await buckets.close();
  });

  test('reports new buckets to its layout only once their assets have loaded', () async {
    final reported = <List<Bucket>>[];
    sut.watchBuckets().listen(reported.add);

    buckets.add(_buckets(1));
    await pumpEventQueue();
    expect(reported, isEmpty);

    assets.complete(const []);
    await pumpEventQueue();
    expect(reported, [_buckets(1)]);
  });

  test('gives a layout that starts late the buckets already loaded, without querying again', () async {
    var queries = 0;
    await sut.dispose();
    sut = TimelineService((
      bucketSource: () {
        queries++;
        return buckets.stream;
      },
      assetSource: (_, _) async => const [],
      origin: TimelineOrigin.main,
    ));
    buckets.add(_buckets(1));
    await pumpEventQueue();

    expect(await sut.watchBuckets().first, _buckets(1));
    expect(queries, 1);
  });

  group('pages', () {
    const total = 10 * kTimelineAssetLoadBatchSize;
    late List<int> offsets;
    late List<BaseAsset> library;

    setUp(() async {
      await sut.dispose();
      offsets = [];
      library = [for (var i = 0; i < total; i++) LocalAssetStub.image1.copyWith(id: '$i')];
      sut = TimelineService((
        bucketSource: () => buckets.stream,
        assetSource: (offset, count) async {
          offsets.add(offset);
          return library.skip(offset).take(count).toList();
        },
        origin: TimelineOrigin.main,
      ));
      buckets.add(_buckets(total));
      await pumpEventQueue();
      offsets.clear();
    });

    test('a jump up the timeline queries once for the rows it lands on', () async {
      await sut.loadAssets(8000, 4);
      offsets.clear();

      await sut.loadAssets(5000, 4);
      for (var row = 5000; row < 5040; row += 4) {
        await sut.loadAssets(row, 4);
      }

      expect(offsets, hasLength(1));
    });

    test('readers far apart keep each other\'s assets', () async {
      await sut.loadAssets(100, 4);
      await sut.loadAssets(9000, 1);

      expect(sut.hasRange(100, 4), isTrue);
      expect(sut.getAssetSafe(9000), library[9000]);
      expect(sut.getIndex(library[100].heroTag), 100);
    });

    test('a range over two pages comes whole', () async {
      const index = kTimelineAssetLoadBatchSize - 2;

      expect(await sut.loadAssets(index, 4), library.sublist(index, index + 4));
      expect(sut.getAssets(index, 4), library.sublist(index, index + 4));
    });

    test('the next page is there before a scroll reaches it', () async {
      sut.getAssets(kTimelineAssetLoadBatchSize - 8, 4);
      await pumpEventQueue();

      expect(sut.hasRange(kTimelineAssetLoadBatchSize, 4), isTrue);
    });

    test('a change shows in every page still loaded', () async {
      await sut.loadAssets(9000, 1);
      library = [LocalAssetStub.image2, ...library];
      buckets.add(_buckets(total + 1));
      await pumpEventQueue();

      expect(sut.getAssetSafe(0), LocalAssetStub.image2);
      expect(sut.getAssetSafe(9001)?.localId, '9000');
    });
  });

  test('a page queried before a change is queried again after it', () async {
    await sut.dispose();
    var current = LocalAssetStub.image1;
    final slow = Completer<void>();
    sut = TimelineService((
      bucketSource: () => buckets.stream,
      assetSource: (offset, count) async {
        final asset = current;
        if (offset > 0 && !slow.isCompleted) {
          await slow.future;
        }
        return List.filled(count, asset);
      },
      origin: TimelineOrigin.main,
    ));
    buckets.add(_buckets(2 * kTimelineAssetLoadBatchSize));
    await pumpEventQueue();

    final loaded = sut.loadAssets(kTimelineAssetLoadBatchSize, 1);
    current = LocalAssetStub.image2;
    buckets.add(_buckets(2 * kTimelineAssetLoadBatchSize));
    await pumpEventQueue();
    slow.complete();

    expect(await loaded, [LocalAssetStub.image2]);
    expect(sut.getAssetSafe(kTimelineAssetLoadBatchSize), LocalAssetStub.image2);
  });

  test('changes wait while the main timeline is held, but not for ever', () {
    fakeAsync((async) {
      final reported = <List<Bucket>>[];
      final source = StreamController<List<Bucket>>();
      final held = TimelineService((
        bucketSource: () => source.stream,
        assetSource: (_, _) async => const [],
        origin: TimelineOrigin.main,
      ));
      held.watchBuckets().listen(reported.add);

      held.hold(true);
      source.add(_buckets(1));
      async.flushMicrotasks();
      expect(reported, isEmpty);

      held.hold(false);
      async.flushMicrotasks();
      expect(reported, [_buckets(1)]);

      held.hold(true);
      source.add(_buckets(2));
      async.elapse(kTimelineMaxHold);
      expect(reported, [_buckets(1), _buckets(2)]);
      unawaited(held.dispose());
      unawaited(source.close());
      async.flushMicrotasks();
    });
  });
}
