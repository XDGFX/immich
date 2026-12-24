import 'dart:async';
import 'dart:math' as math;

import 'package:immich_mobile/constants/constants.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/timeline.model.dart';
import 'package:immich_mobile/domain/models/timeline_snapshot.model.dart';
import 'package:immich_mobile/domain/services/timeline.service.dart';
import 'package:logging/logging.dart';

/// How long the live timeline has to stay unchanged before it is saved, so a burst of sync writes saves once.
const kTimelineSnapshotWriteDelay = Duration(seconds: 3);

/// How long tiles new to the top of the timeline go on settling in, once they have loaded.
const kTimelineSnapshotArrivalWindow = Duration(seconds: 2);

/// Draws the main timeline from its snapshot on a cold start, until its live queries return, and keeps the
/// snapshot up to date.
class TimelineSnapshotService {
  final Future<void> Function(TimelineSnapshot snapshot) _write;
  final Future<TimelineSnapshot?> _stored;
  final Logger _log = Logger('TimelineSnapshotService');

  bool _wentLive = false;
  Set<String> _arrivals = const {};
  Timer? _writeTimer;
  Timer? _arrivalTimer;

  TimelineSnapshotService({required Future<TimelineSnapshot?> Function() read, required this._write})
    : _stored = read().then<TimelineSnapshot?>(
        (snapshot) => snapshot,
        onError: (Object error, StackTrace stack) {
          Logger('TimelineSnapshotService').warning('Failed to read the timeline snapshot', error, stack);
          return null;
        },
      );

  /// Whether [asset] is a tile that has just come into the top of the main timeline, while those settle in.
  bool isArrival(BaseAsset asset) => _arrivals.isNotEmpty && _ids(asset).any(_arrivals.contains);

  /// [live], drawn from the stored snapshot until its own buckets arrive when the snapshot was saved under [key].
  /// Only the first main timeline of the app's run starts from it. Tiles that come into its first page afterwards,
  /// at the swap or from a later sync, settle in.
  TimelineQuery startFrom(TimelineQuery live, String key) {
    TimelineSnapshot? drawn;
    List<Bucket>? liveBuckets;
    List<BaseAsset>? firstPage;

    // Not async*: cancelling a generator waiting in `await for` leaves the live query watching until its next write.
    Stream<List<Bucket>> buckets() => Stream.multi((controller) {
      StreamSubscription<List<Bucket>>? liveSubscription;
      var cancelled = false;
      controller.onCancel = () {
        cancelled = true;
        return liveSubscription?.cancel();
      };
      controller
        ..onPause = () {
          liveSubscription?.pause();
        }
        ..onResume = () {
          liveSubscription?.resume();
        };

      Future<void> start() async {
        final stored = _wentLive ? null : await _stored;
        if (cancelled) {
          return;
        }
        if (!_wentLive && stored != null && stored.key == key) {
          drawn = stored;
          firstPage = stored.assets;
          controller.add(stored.buckets);
        }
        liveSubscription = live.bucketSource().listen(
          (buckets) {
            _wentLive = true;
            liveBuckets = buckets;
            controller.add(buckets);
          },
          onError: controller.addError,
          onDone: controller.close,
        );
        if (controller.isPaused) {
          liveSubscription!.pause();
        }
      }

      unawaited(start());
    });

    Future<List<BaseAsset>> assets(int index, int count) async {
      final snapshot = drawn;
      final current = liveBuckets;
      if (current == null && snapshot != null && snapshot.covers(index, count)) {
        final start = math.min(index, snapshot.assets.length);
        return snapshot.assets.sublist(start, math.min(index + count, snapshot.assets.length));
      }

      final assets = await live.assetSource(index, count);
      if (current != null && index == 0) {
        drawn = null;
        final before = firstPage;
        if (before != null) {
          _settle(before, assets);
        }
        firstPage = assets;
        _save(key, current, assets);
      }
      return assets;
    }

    return (bucketSource: buckets, assetSource: assets, origin: live.origin);
  }

  void _settle(List<BaseAsset> before, List<BaseAsset> after) {
    final known = {for (final asset in before) ..._ids(asset)};
    final arrived = {
      for (final asset in after.take(before.length))
        if (!_ids(asset).any(known.contains)) ..._ids(asset),
    };
    if (arrived.isEmpty) {
      return;
    }
    _arrivals = arrived;
    _arrivalTimer?.cancel();
    _arrivalTimer = Timer(kTimelineSnapshotArrivalWindow, () => _arrivals = const {});
  }

  void _save(String key, List<Bucket> buckets, List<BaseAsset> firstAssets) {
    final snapshot = TimelineSnapshot(
      key: key,
      buckets: buckets.whereType<TimeBucket>().toList(),
      assets: firstAssets.take(kTimelineAssetLoadBatchSize).toList(),
    );
    if (snapshot.buckets.length != buckets.length || !snapshot.covers(0, kTimelineAssetLoadBatchSize)) {
      return;
    }
    _writeTimer?.cancel();
    _writeTimer = Timer(kTimelineSnapshotWriteDelay, () {
      unawaited(
        _write(snapshot).catchError((Object error, StackTrace stack) {
          _log.warning('Failed to write the timeline snapshot', error, stack);
        }),
      );
    });
  }

  static Iterable<String> _ids(BaseAsset asset) => [?asset.localId, ?asset.remoteId];
}
