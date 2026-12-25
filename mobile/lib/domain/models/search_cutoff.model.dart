import 'package:immich_mobile/domain/models/search_result.model.dart';

/// Where a smart search's results stop being strong matches.
class SearchCutoff {
  final double distance;

  /// The closest photos past the cut-off, none if there are none.
  final Set<String> firstPast;

  const SearchCutoff({required this.distance, required this.firstPast});

  /// How many photos of [page] come before the cut-off, or null if the page ends before reaching it.
  ///
  /// The server's index is approximate, so the closest photo past the cut-off can be missing from the page. Any of the
  /// next ones will do, and so will the distance the page got to.
  int? positionIn(SearchResult page) {
    final position = page.assets.indexWhere((asset) => firstPast.contains(asset.id));
    if (position >= 0) {
      return position;
    }
    final furthest = page.furthest;
    return furthest != null && furthest > distance ? page.assets.length : null;
  }
}
