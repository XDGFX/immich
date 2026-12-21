import 'dart:async';

import 'package:fake_async/fake_async.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/constants/constants.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/timeline.model.dart';
import 'package:immich_mobile/domain/models/timeline_snapshot.model.dart';
import 'package:immich_mobile/domain/services/timeline.service.dart';
import 'package:immich_mobile/domain/services/timeline_snapshot.service.dart';

const _key = 'user|true|true';

LocalAsset _asset(String id) => LocalAsset(
  id: id,
  name: '$id.jpg',
  type: AssetType.image,
  createdAt: DateTime.utc(2026, 12, 20),
  updatedAt: DateTime.utc(2026, 12, 20),
  playbackStyle: AssetPlaybackStyle.image,
  isEdited: false,
);

List<TimeBucket> _buckets(int count) => [TimeBucket(date: DateTime.utc(2026, 12, 20), assetCount: count)];

TimelineSnapshot _snapshot(List<String> ids, {String key = _key}) =>
    TimelineSnapshot(key: key, buckets: _buckets(ids.length), assets: ids.map(_asset).toList());

class _LiveQuery {
  final buckets = StreamController<List<Bucket>>.broadcast();
  List<BaseAsset> assets = [];
  int assetLoads = 0;

  TimelineQuery get query => (
    bucketSource: () => buckets.stream,
    assetSource: (index, count) async {
      assetLoads++;
      return assets.skip(index).take(count).toList();
    },
    origin: TimelineOrigin.main,
  );

  void emit(List<String> ids) {
    assets = ids.map(_asset).toList();
    buckets.add(_buckets(ids.length));
  }
}

void main() {
  late _LiveQuery live;
  late List<TimelineSnapshot> written;

  TimelineSnapshotService service(TimelineSnapshot? stored) =>
      TimelineSnapshotService(read: () async => stored, write: (snapshot) async => written.add(snapshot));

  setUp(() {
    live = _LiveQuery();
    written = [];
  });

  test('draws the stored snapshot before the live timeline has loaded', () async {
    final query = service(_snapshot(['a', 'b'])).startFrom(live.query, _key);

    expect(await query.bucketSource().first, _buckets(2));
    expect((await query.assetSource(0, kTimelineAssetLoadBatchSize)).map((asset) => asset.localId), ['a', 'b']);
    expect(live.assetLoads, 0);
  });

  test('draws the live timeline once its buckets arrive', () async {
    final query = service(_snapshot(['a', 'b'])).startFrom(live.query, _key);
    final emitted = <List<Bucket>>[];
    query.bucketSource().listen(emitted.add);
    await pumpEventQueue();

    live.emit(['c', 'a', 'b']);
    await pumpEventQueue();

    expect(emitted, [_buckets(2), _buckets(3)]);
    expect((await query.assetSource(0, 3)).map((asset) => asset.localId), ['c', 'a', 'b']);
  });

  test('leaves out a snapshot saved for another user or other settings', () async {
    final query = service(_snapshot(['a'], key: 'other|true|true')).startFrom(live.query, _key);
    final emitted = <List<Bucket>>[];
    query.bucketSource().listen(emitted.add);
    await pumpEventQueue();

    expect(emitted, isEmpty);
  });

  test('starts only the first main timeline of a run from the snapshot', () async {
    final snapshots = service(_snapshot(['a']));
    snapshots.startFrom(live.query, _key).bucketSource().listen((_) {});
    await pumpEventQueue();
    live.emit(['a']);
    await pumpEventQueue();

    final later = <List<Bucket>>[];
    snapshots.startFrom(live.query, _key).bucketSource().listen(later.add);
    await pumpEventQueue();

    expect(later, isEmpty);
  });

  test('settles in, for a while, the tiles the snapshot did not have', () {
    fakeAsync((async) {
      final snapshots = service(_snapshot(['a', 'b']));
      final query = snapshots.startFrom(live.query, _key);
      query.bucketSource().listen((_) {});
      async.flushMicrotasks();
      live.emit(['c', 'a', 'b']);
      async.flushMicrotasks();
      unawaited(query.assetSource(0, kTimelineAssetLoadBatchSize));
      async.flushMicrotasks();

      expect(
        [
          for (final id in ['a', 'b', 'c']) snapshots.isArrival(_asset(id)),
        ],
        [false, false, true],
      );

      async.elapse(kTimelineSnapshotArrivalWindow);
      expect(snapshots.isArrival(_asset('c')), isFalse);
    });
  });

  test('stops watching the live timeline as soon as it is disposed', () async {
    final timeline = TimelineService(service(_snapshot(['a'])).startFrom(live.query, _key));
    await pumpEventQueue();
    live.emit(['a']);
    await pumpEventQueue();

    await timeline.dispose().timeout(const Duration(seconds: 1));

    expect(live.buckets.hasListener, isFalse);
  });

  test('settles in a photo that a sync brings in after the live timeline has loaded', () {
    fakeAsync((async) {
      final snapshots = service(null);
      final query = snapshots.startFrom(live.query, _key);
      query.bucketSource().listen((_) {});
      async.flushMicrotasks();
      for (final ids in [
        ['a'],
        ['synced', 'a'],
      ]) {
        live.emit(ids);
        async.flushMicrotasks();
        unawaited(query.assetSource(0, kTimelineAssetLoadBatchSize));
        async.flushMicrotasks();
      }

      expect([snapshots.isArrival(_asset('a')), snapshots.isArrival(_asset('synced'))], [false, true]);
    });
  });

  group('a timeline drawn from its snapshot', () {
    Future<TimelineService> drawnFrom(TimelineSnapshot snapshot) async {
      final timeline = TimelineService(service(snapshot).startFrom(live.query, _key));
      addTearDown(timeline.dispose);
      await pumpEventQueue();
      return timeline;
    }

    Future<List<String?>> tiles(TimelineService timeline) async =>
        (await timeline.loadAssets(0, timeline.totalAssets)).map((asset) => asset.localId).toList();

    test('takes in photos added since, above the ones it had', () async {
      final timeline = await drawnFrom(_snapshot(['a', 'b']));
      expect(await tiles(timeline), ['a', 'b']);

      live.emit(['new', 'a', 'b']);
      await pumpEventQueue();

      expect(await tiles(timeline), ['new', 'a', 'b']);
    });

    test('drops photos deleted since', () async {
      final timeline = await drawnFrom(_snapshot(['a', 'b', 'c']));

      live.emit(['a', 'c']);
      await pumpEventQueue();

      expect(await tiles(timeline), ['a', 'c']);
      expect(timeline.getAssetSafe(2), isNull);
    });

    test('takes in a photo replaced by another, though the counts are the same', () async {
      final timeline = await drawnFrom(_snapshot(['a', 'b']));

      live.emit(['a', 'replacement']);
      await pumpEventQueue();

      expect(await tiles(timeline), ['a', 'replacement']);
    });

    test('goes on taking in changes after the first live load', () async {
      final timeline = await drawnFrom(_snapshot(['a']));
      live.emit(['a']);
      await pumpEventQueue();

      live.emit(['b', 'a']);
      await pumpEventQueue();

      expect(await tiles(timeline), ['b', 'a']);
    });

    test('loads rows past the snapshot from the live query before the live buckets arrive', () async {
      final ids = [for (var i = 0; i < kTimelineAssetLoadBatchSize + 100; i++) 'asset-$i'];
      final timeline = await drawnFrom(
        TimelineSnapshot(
          key: _key,
          buckets: _buckets(ids.length),
          assets: ids.take(kTimelineAssetLoadBatchSize).map(_asset).toList(),
        ),
      );
      live.assets = ids.map(_asset).toList();

      final row = await timeline.loadAssets(kTimelineAssetLoadBatchSize + 50, 4);

      expect(row.map((asset) => asset.localId), ids.skip(kTimelineAssetLoadBatchSize + 50).take(4));
    });
  });

  test('saves the live timeline once its writes have stopped for a while', () {
    fakeAsync((async) {
      final query = service(null).startFrom(live.query, _key);
      query.bucketSource().listen((_) {});
      async.flushMicrotasks();

      for (final ids in [
        ['a'],
        ['b', 'a'],
      ]) {
        live.emit(ids);
        async.flushMicrotasks();
        unawaited(query.assetSource(0, kTimelineAssetLoadBatchSize));
        async.flushMicrotasks();
      }
      async.elapse(kTimelineSnapshotWriteDelay);

      expect(written, hasLength(1));
      expect(written.single.key, _key);
      expect(written.single.buckets, _buckets(2));
      expect(written.single.assets.map((asset) => asset.localId), ['b', 'a']);
    });
  });
}
