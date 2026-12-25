import 'dart:async';
import 'dart:math' as math;

import 'package:immich_mobile/constants/constants.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/events.model.dart';
import 'package:immich_mobile/domain/models/locked_view.model.dart';
import 'package:immich_mobile/domain/models/map.model.dart';
import 'package:immich_mobile/domain/models/timeline.model.dart';
import 'package:immich_mobile/domain/services/timeline_snapshot.service.dart';
import 'package:immich_mobile/domain/utils/event_stream.dart';
import 'package:immich_mobile/infrastructure/repositories/settings.repository.dart';
import 'package:immich_mobile/infrastructure/repositories/timeline.repository.dart';
import 'package:immich_mobile/utils/async_mutex.dart';

typedef TimelineAssetSource = Future<List<BaseAsset>> Function(int index, int count);

typedef TimelineBucketSource = Stream<List<Bucket>> Function();

typedef TimelineQuery = ({TimelineAssetSource assetSource, TimelineBucketSource bucketSource, TimelineOrigin origin});

enum TimelineOrigin {
  main,
  localAlbum,
  remoteAlbum,
  remoteAssets,
  favorite,
  trash,
  archive,
  lockedFolder,
  video,
  place,
  person,
  map,
  search,
  deepLink,
  albumActivities,
  folder,
  recentlyAdded,
}

class TimelineFactory {
  final TimelineRepository _timelineRepository;
  final SettingsRepository _settingsRepository;

  const TimelineFactory({required this._timelineRepository, required this._settingsRepository});

  GroupAssetsBy get groupBy {
    final group = _settingsRepository.appConfig.timeline.groupAssetsBy;
    // We do not support auto grouping in the new timeline yet, fallback to day grouping
    return group == GroupAssetsBy.auto ? GroupAssetsBy.day : group;
  }

  /// The main timeline; with [snapshots], drawn from the last one saved under [snapshotKey] until its queries return.
  TimelineService main(List<String> timelineUsers, {TimelineSnapshotService? snapshots, String snapshotKey = ''}) {
    final query = _timelineRepository.main(timelineUsers, groupBy);
    return TimelineService(snapshots == null ? query : snapshots.startFrom(query, '$groupBy|$snapshotKey'));
  }

  /// A timeline that stays loading, for while the inputs of its query are not yet known.
  TimelineService pending(TimelineOrigin origin) => TimelineService((
    bucketSource: () => Stream<List<Bucket>>.multi((_) {}),
    assetSource: (_, _) async => const <BaseAsset>[],
    origin: origin,
  ));

  TimelineService localAlbum({required String albumId}) =>
      TimelineService(_timelineRepository.localAlbum(albumId, groupBy));

  TimelineService remoteAlbum({required String albumId}) =>
      TimelineService(_timelineRepository.remoteAlbum(albumId, groupBy));

  TimelineService remoteAssets(String userId) => TimelineService(_timelineRepository.remote(userId, groupBy));

  TimelineService recentlyAdded(String userId) => TimelineService(_timelineRepository.recentlyAdded(userId, groupBy));

  TimelineService favorite(String userId) => TimelineService(_timelineRepository.favorite(userId, groupBy));

  TimelineService trash(String userId) => TimelineService(_timelineRepository.trash(userId, groupBy));

  TimelineService archive(String userId) => TimelineService(_timelineRepository.archived(userId, groupBy));

  TimelineService lockedFolder(String userId, LockedView view) =>
      TimelineService(_timelineRepository.locked(userId, groupBy, view: view));

  TimelineService video(String userId) => TimelineService(_timelineRepository.video(userId, groupBy));

  TimelineService place(String place) => TimelineService(_timelineRepository.place(place, groupBy));

  TimelineService person(String userId, String personId) =>
      TimelineService(_timelineRepository.person(userId, personId, groupBy));

  TimelineService fromAssets(List<BaseAsset> assets, TimelineOrigin type) =>
      TimelineService(_timelineRepository.fromAssets(assets, type));

  /// Assets held elsewhere, read again on each of [changes].
  TimelineService fromAssetStream(
    List<BaseAsset> Function() getAssets,
    List<Bucket> Function() getBuckets,
    Stream<void> changes,
    TimelineOrigin type,
  ) => TimelineService(_timelineRepository.fromAssetStream(getAssets, getBuckets, changes, type));

  TimelineService fromAssetsWithBuckets(List<BaseAsset> assets, TimelineOrigin type) =>
      TimelineService(_timelineRepository.fromAssetsWithBuckets(assets, type));

  /// Creates a TimelineService for serving geographical map queries, such assets within bounded locations
  TimelineService geographicMap(
    List<String> userIds,
    TimelineMapOptions Function() currentOptions,
    Stream<TimelineMapOptions> optionsStream,
  ) => TimelineService(_timelineRepository.geographicMap(userIds, currentOptions, optionsStream, groupBy));
}

/// The assets of one timeline, by position. Holds the pages in use, so that readers far apart, such as the grid and the
/// viewer above it, do not push out each other's.
class TimelineService {
  static const _pageSize = kTimelineAssetLoadBatchSize;
  static const _maxPages = 6;

  /// Pages reloaded before new buckets are shown: those on screen, and one more for a viewer elsewhere in the timeline.
  static const _maxReloadedPages = 3;

  final TimelineAssetSource _assetSource;
  final TimelineBucketSource _bucketSource;
  final TimelineOrigin origin;
  final AsyncMutex _reloads = AsyncMutex();

  /// By page number, least recently used first.
  Map<int, List<BaseAsset>> _pages = {};
  final Map<int, Future<List<BaseAsset>>> _loading = {};

  /// Which reload [_pages] is from. A page queried before a reload may hold assets that have since moved.
  int _generation = 0;
  bool _disposed = false;
  StreamSubscription? _bucketSubscription;
  final StreamController<List<Bucket>> _loaded = StreamController.broadcast();
  List<Bucket>? _loadedBuckets;
  Timer? _holdLimit;

  int _totalAssets = 0;
  int get totalAssets => _totalAssets;

  TimelineService(TimelineQuery query)
    : this._(assetSource: query.assetSource, bucketSource: query.bucketSource, origin: query.origin);

  TimelineService._({required this._assetSource, required this._bucketSource, required this.origin}) {
    _bucketSubscription = _bucketSource().listen(
      (buckets) => unawaited(_reloads.run(() => _reload(buckets))),
      onError: _loaded.addError,
    );
  }

  Future<void> _reload(List<Bucket> buckets) async {
    final totalAssets = buckets.fold<int>(0, (acc, bucket) => acc + bucket.assetCount);
    final inUse = _pages.keys.toList().reversed.take(_maxReloadedPages).toList().reversed;
    final numbers = {
      for (final number in inUse)
        if (number * _pageSize < totalAssets) number,
      if (totalAssets > 0 && !inUse.any((number) => number * _pageSize < totalAssets)) 0,
    };
    final assets = await numbers.map(_queryPage).wait;
    if (_disposed) {
      return;
    }

    _pages = Map.fromIterables(numbers, assets);
    _generation++;
    _loading.clear();
    // change the state's total assets count only after the pages are reloaded
    _totalAssets = totalAssets;
    _loadedBuckets = buckets;
    _loaded.add(buckets);
    EventStream.shared.emit(const TimelineReloadEvent());
  }

  /// The buckets whose assets are loaded: the latest straight away, then each one as its assets load, so a layout
  /// built from them never shows the assets of the buckets before.
  Stream<List<Bucket>> Function() get watchBuckets =>
      () => Stream.multi((controller) {
        final latest = _loadedBuckets;
        if (latest != null) {
          controller.add(latest);
        }
        final subscription = _loaded.stream.listen(controller.add, onError: controller.addError);
        controller.onCancel = subscription.cancel;
      });

  /// While the main timeline is [held], as while it scrolls, changes to the library wait, for [kTimelineMaxHold] at most.
  void hold(bool held) {
    // The other timelines watch their query directly, which runs again on every resume.
    if (origin != TimelineOrigin.main || held == (_holdLimit != null)) {
      return;
    }
    if (held) {
      _bucketSubscription?.pause();
      _holdLimit = Timer(kTimelineMaxHold, () => _bucketSubscription?.resume());
      return;
    }
    if (_holdLimit!.isActive) {
      _holdLimit!.cancel();
      _bucketSubscription?.resume();
    }
    _holdLimit = null;
  }

  /// The [count] assets from [index], or those there are.
  Future<List<BaseAsset>> loadAssets(int index, int count) async {
    if (count <= 0 || index < 0) {
      return const [];
    }
    final first = index ~/ _pageSize;
    final pages = await [
      for (var number = first; number <= (index + count - 1) ~/ _pageSize; number++) _loadPage(number),
    ].wait;
    return pages.expand((page) => page).skip(index - first * _pageSize).take(count).toList();
  }

  Future<List<BaseAsset>> _loadPage(int number) {
    final page = _pages[number];
    // A page is short of the timeline's total when an asset was deleted after the buckets were counted
    final isWhole = page != null && page.length >= math.min(_pageSize, _totalAssets - number * _pageSize);
    return isWhole ? Future.value(page) : _loading[number] ??= _queryCurrentPage(number);
  }

  Future<List<BaseAsset>> _queryCurrentPage(int number) async {
    final generation = _generation;
    try {
      final assets = await _queryPage(number);
      if (_disposed) {
        return assets;
      }
      if (generation != _generation) {
        return await _loadPage(number);
      }
      _pages[number] = assets;
      if (_pages.length > _maxPages) {
        _pages.remove(_pages.keys.first);
      }
      return assets;
    } finally {
      if (generation == _generation) {
        unawaited(_loading.remove(number));
      }
    }
  }

  Future<List<BaseAsset>> _queryPage(int number) => _assetSource(number * _pageSize, _pageSize);

  bool hasRange(int index, int count) {
    if (index < 0 || index >= _totalAssets || index + count > _totalAssets) {
      return false;
    }
    for (var number = index ~/ _pageSize; number <= (index + count - 1) ~/ _pageSize; number++) {
      final page = _pages[number];
      if (page == null || page.length < math.min(_pageSize, index + count - number * _pageSize)) {
        return false;
      }
    }
    return true;
  }

  List<BaseAsset> getAssets(int index, int count) {
    if (!hasRange(index, count)) {
      throw RangeError('TimelineService::getAssets Index out of range');
    }
    _loadAhead(index);
    return [for (var i = index; i < index + count; i++) _use(i ~/ _pageSize)[i % _pageSize]];
  }

  /// Loads the page next to [index] once it is near that end of its own, before a scroll gets there.
  void _loadAhead(int index) {
    final number = index ~/ _pageSize;
    final next = switch (index % _pageSize) {
      < _pageSize ~/ 4 => number - 1,
      >= _pageSize * 3 ~/ 4 => number + 1,
      _ => number,
    };
    if (next >= 0 && next * _pageSize < _totalAssets && !_pages.containsKey(next) && !_loading.containsKey(next)) {
      // A failure shows when a row there asks for the page itself
      _loadPage(next).ignore();
    }
  }

  /// The loaded page [number], now the most recently used.
  List<BaseAsset> _use(int number) {
    final page = _pages[number]!;
    if (_pages.keys.last != number) {
      _pages
        ..remove(number)
        ..[number] = page;
    }
    return page;
  }

  // Preload assets around the given index for asset viewer
  Future<void> preloadAssets(int index) => loadAssets(index, math.min(5, _totalAssets - index));

  BaseAsset getRandomAsset() {
    final random = math.Random();
    final page = _pages.values.elementAt(random.nextInt(_pages.length));
    return page.elementAt(random.nextInt(page.length));
  }

  /// Gets an asset at the given index, automatically loading its page if needed.
  /// This is an async version that can handle out-of-range indices by loading the appropriate page.
  Future<BaseAsset?> getAssetAsync(int index) async {
    if (index < 0 || index >= _totalAssets) {
      return null;
    }

    final loaded = getAssetSafe(index);
    if (loaded != null) {
      return loaded;
    }

    try {
      final assets = await loadAssets(index, 1);
      return assets.isNotEmpty ? assets.first : null;
    } catch (e) {
      return null;
    }
  }

  /// Safely gets an asset at the given index without throwing a RangeError.
  /// Returns null if the index is out of bounds or its page is not loaded.
  /// For automatic loading, use getAssetAsync instead.
  BaseAsset? getAssetSafe(int index) => hasRange(index, 1) ? _use(index ~/ _pageSize)[index % _pageSize] : null;

  /// Finds the index of an asset by its heroTag within the loaded pages, the one used last first.
  /// Returns null if the asset is not found there.
  int? getIndex(String heroTag) {
    for (final MapEntry(key: number, value: page) in _pages.entries.toList().reversed) {
      final index = page.indexWhere((a) => a.heroTag == heroTag);
      if (index >= 0) {
        return number * _pageSize + index;
      }
    }
    return null;
  }

  Set<BaseAsset> refreshAssets(Set<BaseAsset> assets) {
    final byId = {
      for (final asset in assets) ?asset.remoteId: asset,
      for (final asset in assets) ?asset.localId: asset,
    };
    final reloaded = {
      for (final page in _pages.values)
        for (final asset in page) ?(byId[asset.remoteId] ?? byId[asset.localId]): asset,
    };
    return {for (final asset in assets) reloaded[asset] ?? asset};
  }

  Future<void> dispose() async {
    _disposed = true;
    _holdLimit?.cancel();
    await _bucketSubscription?.cancel();
    _bucketSubscription = null;
    await _loaded.close();
    _pages = {};
  }
}
