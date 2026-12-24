import 'package:immich_mobile/domain/models/search_cutoff.model.dart';
import 'package:immich_mobile/domain/models/search_result.model.dart';
import 'package:immich_mobile/extensions/asset_extensions.dart';
import 'package:immich_mobile/infrastructure/repositories/search_api.repository.dart';
import 'package:immich_mobile/models/search/search_filter.model.dart';
import 'package:logging/logging.dart';

class SearchService {
  /// Photos closer than this to the typed text are strong matches: docs/research/2026-12-24-search-quality.md.
  static const cutoffDistance = 0.907;

  /// The model [cutoffDistance] was tuned on. Distances mean nothing on another.
  static const cutoffModel = 'ViT-B-16-SigLIP2__webli';

  /// Enough that a page past the cut-off holds one of them, though the server's index misses some.
  static const _photosPastCutoff = 20;

  final _log = Logger("SearchService");
  final SearchApiRepository _searchApiRepository;

  SearchService(this._searchApiRepository);

  Future<SearchResult?> search(SearchFilter filter, String? page) async {
    try {
      final response = await _searchApiRepository.search(filter, page);

      if (response == null || response.assets.items.isEmpty) {
        return null;
      }

      final cursor = response.assets.nextCursor;
      return SearchResult(
        assets: response.assets.items.map((e) => e.toDto()).toList(),
        nextPage: filter.isSmart ? cursor : response.assets.nextPage,
        furthest: filter.isSmart && cursor != null ? SearchApiRepository.distanceOfCursor(cursor) : null,
      );
    } catch (error, stackTrace) {
      _log.severe("Failed to search for assets", error, stackTrace);
    }
    return null;
  }

  /// Where the results of [filter] stop being strong matches, or null if that can't be told.
  Future<SearchCutoff?> findCutoff(SearchFilter filter) async {
    if (filter.context?.isEmpty ?? true) {
      return null;
    }

    try {
      final (model, past) = await (
        _searchApiRepository.getSmartSearchModel(),
        _searchApiRepository.searchSmartBeyond(filter, cutoffDistance, size: _photosPastCutoff),
      ).wait;
      return model != cutoffModel || past == null
          ? null
          : SearchCutoff(distance: cutoffDistance, firstPast: {for (final asset in past.assets.items) asset.id});
    } catch (error, stackTrace) {
      _log.warning("Failed to find where strong matches end", error, stackTrace);
      return null;
    }
  }
}
