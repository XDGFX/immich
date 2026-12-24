import 'dart:async';

import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/search_cutoff.model.dart';
import 'package:immich_mobile/domain/services/search.service.dart';
import 'package:immich_mobile/domain/utils/asset_groups.dart';
import 'package:immich_mobile/infrastructure/repositories/remote_asset.repository.dart';
import 'package:immich_mobile/infrastructure/repositories/search_api.repository.dart';
import 'package:immich_mobile/models/search/search_filter.model.dart';
import 'package:immich_mobile/providers/infrastructure/db.provider.dart';
import 'package:immich_mobile/providers/infrastructure/search.provider.dart';

final searchPreFilterProvider = NotifierProvider<SearchFilterProvider, SearchFilter?>(SearchFilterProvider.new);

class SearchFilterProvider extends Notifier<SearchFilter?> {
  @override
  SearchFilter? build() {
    return null;
  }

  void setFilter(SearchFilter? filter) {
    state = filter;
  }

  void clear() {
    state = null;
  }
}

enum SearchHeading { bestMatches, noStrongMatches, lessRelevant }

/// A run of tiles under one heading.
typedef SearchSection = ({SearchHeading heading, int tileCount});

class SearchState {
  final AssetGroups groups;

  /// The tiles of [groups] by how well they match, or none if that can't be told.
  final List<SearchSection> sections;
  final bool hasMore;
  final bool isLoading;

  const SearchState({
    this.groups = AssetGroups.empty,
    this.sections = const [],
    this.hasMore = true,
    this.isLoading = false,
  });

  SearchState copyWith({bool? hasMore, bool? isLoading}) => SearchState(
    groups: groups,
    sections: sections,
    hasMore: hasMore ?? this.hasMore,
    isLoading: isLoading ?? this.isLoading,
  );
}

final paginatedSearchProvider = StateNotifierProvider<PaginatedSearchNotifier, SearchState>(
  (ref) => PaginatedSearchNotifier(ref.watch(searchServiceProvider), ref.watch(driftProvider).remoteAssetRepository),
);

class PaginatedSearchNotifier extends StateNotifier<SearchState> {
  /// How many tiles each load adds, if there are that many: enough to fill the screen, so that scrolling loads more.
  static const _tilesPerLoad = SearchApiRepository.smartPageSize;

  final SearchService _searchService;
  final RemoteAssetRepository _remoteAssetRepository;

  StreamSubscription<Set<String>>? _deletedIdsSubscription;
  List<BaseAsset> _results = const [];

  /// [_results] in groups, with any deleted since.
  AssetGroups _groups = AssetGroups.empty;
  String? _nextPage;
  bool _hasMore = true;
  bool _isLoading = false;

  /// Null until the first page is in, and after it if the results can't be divided.
  SearchCutoff? _cutoff;

  /// How many of [_results] are strong matches, once they reach the cut-off.
  int? _strongCount;

  /// Changes with each new search, so that a page still on its way for the last one is dropped.
  Object _searchToken = Object();

  PaginatedSearchNotifier(this._searchService, this._remoteAssetRepository) : super(const SearchState());

  /// The latest groups, each time the tiles or what they stand for change.
  Stream<AssetGroups> get groups =>
      stream.map((state) => state.groups).distinct((previous, next) => previous.showsSameTilesAs(next));

  Future<void> search(SearchFilter filter) async {
    if (!_hasMore || _isLoading) {
      return;
    }

    final token = _searchToken;
    final visibility = filter.display.isArchive ? AssetVisibility.archive : AssetVisibility.timeline;
    final isSmart = filter.isSmart;
    _isLoading = true;
    state = state.copyWith(isLoading: true);

    final enoughTiles = state.groups.covers.length + _tilesPerLoad;
    do {
      final findsCutoff = isSmart && _nextPage == null;
      final (result, cutoff) = await (
        _searchService.search(filter, _nextPage),
        findsCutoff ? _searchService.findCutoff(filter) : Future.value(_cutoff),
      ).wait;
      final assets = result == null || !isSmart ? result?.assets : await _withStacks(result.assets);
      if (!mounted || token != _searchToken) {
        return;
      }

      if (result == null || assets == null) {
        break;
      }

      _cutoff = cutoff;
      final position = _strongCount == null ? cutoff?.positionIn(result) : null;
      if (position != null) {
        _strongCount = _results.length + position;
      }
      _results = [..._results, ...assets];
      _groups = isSmart ? AssetGroups.byStack(_results) : AssetGroups.ungrouped(_results);
      _nextPage = result.nextPage;
      _hasMore = _nextPage != null;
      _isLoading = isSmart && _hasMore && _groups.covers.length < enoughTiles;
      _watchDeletedIds(visibility);
    } while (_isLoading);

    if (_isLoading) {
      _isLoading = false;
      state = state.copyWith(hasMore: _hasMore, isLoading: false);
    }
  }

  void clear() {
    unawaited(_deletedIdsSubscription?.cancel());
    _deletedIdsSubscription = null;
    _searchToken = Object();
    _results = const [];
    _groups = AssetGroups.empty;
    _nextPage = null;
    _hasMore = true;
    _cutoff = null;
    _strongCount = null;
    _isLoading = false;
    _emit(const {});
  }

  /// The server's search results don't say which stack a photo is in, so that comes from the phone's database.
  Future<List<BaseAsset>> _withStacks(List<BaseAsset> assets) async {
    final stackIds = await _remoteAssetRepository.getStackIds(assets.map((asset) => asset.id));
    return [for (final asset in assets) asset is RemoteAsset ? asset.copyWith(stackId: stackIds[asset.id]) : asset];
  }

  void _watchDeletedIds(AssetVisibility visibility) {
    unawaited(_deletedIdsSubscription?.cancel());

    final ids = _results.whereType<RemoteAsset>().map((asset) => asset.id);
    _deletedIdsSubscription = _remoteAssetRepository.watchDeletedAssetIds(ids, visibility).listen(_emit);
  }

  void _emit(Set<String> deletedIds) {
    final groups = _groups.without(deletedIds);
    state = SearchState(groups: groups, sections: _sectionsOf(groups), hasMore: _hasMore, isLoading: _isLoading);
  }

  /// A group keeps its section when its cover is deleted, as it keeps its place.
  List<SearchSection> _sectionsOf(AssetGroups shown) {
    if (_cutoff == null) {
      return const [];
    }

    final strong = {for (final asset in _results.take(_strongCount ?? _results.length)) asset.id};
    final strongTiles = shown.covers.takeWhile((cover) => strong.contains(_groups.coverOf(cover).id)).length;
    final otherTiles = shown.covers.length - strongTiles;
    return [
      if (strongTiles > 0) (heading: SearchHeading.bestMatches, tileCount: strongTiles),
      if (otherTiles > 0)
        (heading: strong.isEmpty ? SearchHeading.noStrongMatches : SearchHeading.lessRelevant, tileCount: otherTiles),
    ];
  }

  @override
  void dispose() {
    unawaited(_deletedIdsSubscription?.cancel());
    super.dispose();
  }
}
