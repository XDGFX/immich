import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/timeline.model.dart';
import 'package:immich_mobile/domain/services/timeline.service.dart';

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
}
