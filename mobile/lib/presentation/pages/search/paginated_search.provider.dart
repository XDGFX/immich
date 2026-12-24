import 'dart:async';

import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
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

class SearchState {
  final AssetGroups groups;
  final int? nextPage;
  final bool isLoading;

  const SearchState({this.groups = AssetGroups.empty, this.nextPage = 1, this.isLoading = false});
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
  int? _nextPage = 1;
  bool _isLoading = false;

  /// Changes with each new search, so that a page still on its way for the last one is dropped.
  Object _searchToken = Object();

  PaginatedSearchNotifier(this._searchService, this._remoteAssetRepository) : super(const SearchState());

  /// The latest groups, each time the tiles or what they stand for change.
  Stream<AssetGroups> get groups =>
      stream.map((state) => state.groups).distinct((previous, next) => previous.showsSameTilesAs(next));

  Future<void> search(SearchFilter filter) async {
    if (_nextPage == null || _isLoading) {
      return;
    }

    final token = _searchToken;
    final visibility = filter.display.isArchive ? AssetVisibility.archive : AssetVisibility.timeline;
    final isSmart = filter.isSmart;
    _isLoading = true;
    state = SearchState(groups: state.groups, nextPage: _nextPage, isLoading: true);

    final enoughTiles = state.groups.covers.length + _tilesPerLoad;
    do {
      final result = await _searchService.search(filter, _nextPage!);
      final assets = result == null || !isSmart ? result?.assets : await _withStacks(result.assets);
      if (!mounted || token != _searchToken) {
        return;
      }

      if (result == null || assets == null) {
        break;
      }

      _results = [..._results, ...assets];
      _groups = isSmart ? AssetGroups.byStack(_results) : AssetGroups.ungrouped(_results);
      _nextPage = result.nextPage;
      _isLoading = isSmart && _nextPage != null && _groups.covers.length < enoughTiles;
      _watchDeletedIds(visibility);
    } while (_isLoading);

    if (_isLoading) {
      _isLoading = false;
      state = SearchState(groups: state.groups, nextPage: _nextPage);
    }
  }

  void clear() {
    unawaited(_deletedIdsSubscription?.cancel());
    _deletedIdsSubscription = null;
    _searchToken = Object();
    _results = const [];
    _groups = AssetGroups.empty;
    _nextPage = 1;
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
    state = SearchState(groups: _groups.without(deletedIds), nextPage: _nextPage, isLoading: _isLoading);
  }

  @override
  void dispose() {
    unawaited(_deletedIdsSubscription?.cancel());
    super.dispose();
  }
}
