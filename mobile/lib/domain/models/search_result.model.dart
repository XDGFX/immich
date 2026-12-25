import 'package:freezed_annotation/freezed_annotation.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';

part 'search_result.model.freezed.dart';

@Freezed(toStringOverride: false)
abstract class SearchResult with _$SearchResult {
  const SearchResult._();

  /// [nextPage] is what to ask for next, null after the last page. [furthest] is how far the last photo here is from what
  /// was asked for, when the server says. [unwanted] are the ids of any taken outside the dates asked for, which the
  /// server can't tell.
  const factory SearchResult({
    required List<BaseAsset> assets,
    String? nextPage,
    double? furthest,
    @Default({}) Set<String> unwanted,
  }) = _SearchResult;

  bool isWanted(BaseAsset asset) => !unwanted.contains(asset.id);

  List<BaseAsset> get wanted => unwanted.isEmpty ? assets : assets.where(isWanted).toList();

  // Explicitly don't log results, only attributes
  @override
  String toString() => 'SearchResult(assets: ${assets.length}, nextPage: $nextPage)';
}
