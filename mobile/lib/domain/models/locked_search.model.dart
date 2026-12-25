import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';

/// What to look for in the locked folder.
sealed class LockedSearch {
  const LockedSearch();
}

/// Files that show something like [text].
class LockedContentSearch extends LockedSearch {
  final String text;
  final String language;

  const LockedContentSearch(this.text, {required this.language});
}

/// Files with [text] in their name or the path of their folder.
class LockedNameSearch extends LockedSearch {
  final String text;

  const LockedNameSearch(this.text);
}

/// Files that look like the asset with [assetId], closest first.
class LockedSimilarSearch extends LockedSearch {
  final String assetId;

  const LockedSimilarSearch(this.assetId);
}

/// One page of results, and the cursor of the next, null after the last.
typedef LockedSearchResults = ({List<RemoteAsset> assets, String? next});
