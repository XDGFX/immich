import 'dart:async';

import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/search_term.model.dart';
import 'package:immich_mobile/domain/services/search_session.dart';
import 'package:immich_mobile/domain/services/typed_search.service.dart';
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

  /// What was understood in the typed text.
  final List<SearchTerm> terms;

  /// Those of [terms] that no photo matches.
  final Set<SearchTerm> unmatchedTerms;
  final bool hasMore;
  final bool isLoading;

  const SearchState({
    this.groups = AssetGroups.empty,
    this.sections = const [],
    this.terms = const [],
    this.unmatchedTerms = const {},
    this.hasMore = true,
    this.isLoading = false,
  });

  SearchState copyWith({bool? hasMore, bool? isLoading}) => SearchState(
    groups: groups,
    sections: sections,
    terms: terms,
    unmatchedTerms: unmatchedTerms,
    hasMore: hasMore ?? this.hasMore,
    isLoading: isLoading ?? this.isLoading,
  );
}

final paginatedSearchProvider = StateNotifierProvider<PaginatedSearchNotifier, SearchState>(
  (ref) => PaginatedSearchNotifier(
    ref.watch(typedSearchServiceProvider).start,
    ref.watch(driftProvider).remoteAssetRepository,
  ),
);

class PaginatedSearchNotifier extends StateNotifier<SearchState> {
  /// How many tiles each load adds, if there are that many: enough to fill the screen, so that scrolling loads more.
  static const _tilesPerLoad = SearchApiRepository.smartPageSize;

  final Future<StartedSearch> Function(SearchFilter filter) _start;
  final RemoteAssetRepository _remoteAssetRepository;

  StreamSubscription<Set<String>>? _deletedIdsSubscription;
  List<BaseAsset> _results = const [];

  /// [_results] in groups, with any deleted since.
  AssetGroups _groups = AssetGroups.empty;
  SearchSession? _session;
  List<SearchTerm> _terms = const [];
  Set<SearchTerm> _unmatchedTerms = const {};
  bool _hasMore = true;
  bool _isLoading = false;

  /// How many of [_results] are best matches, or null if they can't be divided.
  int? _strongCount;

  /// Changes with each new search, so that a page still on its way for the last one is dropped.
  Object _searchToken = Object();

  PaginatedSearchNotifier(this._start, this._remoteAssetRepository) : super(const SearchState());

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

    var session = _session;
    if (session == null) {
      final started = await _start(filter);
      if (!mounted || token != _searchToken) {
        return;
      }
      session = _session = started.session;
      _terms = started.terms;
      _unmatchedTerms = started.unmatched;
    }

    final enoughTiles = state.groups.covers.length + _tilesPerLoad;
    do {
      final batch = await session.next();
      final assets = batch == null || !isSmart ? batch?.assets : await _withStacks(batch.assets);
      if (!mounted || token != _searchToken) {
        return;
      }

      if (batch == null || assets == null) {
        break;
      }

      // Best matches all come first, so none count once a batch has held anything else.
      final strongBefore = _strongCount ?? 0;
      _strongCount = !session.isDivided
          ? null
          : strongBefore < _results.length
          ? strongBefore
          : strongBefore + batch.strong;
      _results = [..._results, ...assets];
      _groups = isSmart ? AssetGroups.byStack(_results) : AssetGroups.ungrouped(_results);
      _hasMore = session.hasMore;
      // A page cut down to the dates or filters picked may not fill the screen either.
      final mayFallShort = isSmart || filter.date.span != null || filter.exactFilters.isNotEmpty;
      _isLoading = mayFallShort && _hasMore && _groups.covers.length < enoughTiles;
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
    _session = null;
    _terms = const [];
    _unmatchedTerms = const {};
    _hasMore = true;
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
    state = SearchState(
      groups: groups,
      sections: _sectionsOf(groups),
      terms: _terms,
      unmatchedTerms: _unmatchedTerms,
      hasMore: _hasMore,
      isLoading: _isLoading,
    );
  }

  /// A group keeps its section when its cover is deleted, as it keeps its place.
  List<SearchSection> _sectionsOf(AssetGroups shown) {
    final strongCount = _strongCount;
    if (strongCount == null) {
      return const [];
    }

    final strong = {for (final asset in _results.take(strongCount)) asset.id};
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
