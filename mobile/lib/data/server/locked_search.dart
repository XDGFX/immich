import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/data/server/api_repository.dart';
import 'package:immich_mobile/domain/models/locked_search.model.dart';
import 'package:immich_mobile/extensions/asset_extensions.dart';
import 'package:immich_mobile/providers/api.provider.dart';
import 'package:openapi/api.dart';

final lockedSearchApiRepositoryProvider = Provider(
  (ref) => LockedSearchApiRepository(ref.watch(apiServiceProvider).searchApi),
);

class LockedSearchApiRepository extends ApiRepository {
  static const pageSize = 100;

  final SearchApi _api;

  const LockedSearchApiRepository(this._api);

  /// The page of [search] at [cursor], or the first.
  Future<LockedSearchResults> search(LockedSearch search, {String? cursor}) async {
    final response = await checkNull(switch (search) {
      LockedContentSearch(:final text, :final language) => _smart(cursor, text: text, language: language),
      LockedSimilarSearch(:final assetId) => _smart(cursor, assetId: assetId),
      LockedNameSearch(:final text) => _api.searchAssets(
        MetadataSearchDto(
          filter: Optional.present(_lockedFilter(nameOrPath: text)),
          cursor: _present(cursor),
          size: const Optional.present(pageSize),
          // These default to empty lists, which the server refuses beside a filter
          albumIds: const Optional.absent(),
          personIds: const Optional.absent(),
          tagIds: const Optional.absent(),
        ),
      ),
    });
    return (assets: [for (final asset in response.assets.items) asset.toDto()], next: response.assets.nextCursor);
  }

  Future<SearchResponseDto?> _smart(String? cursor, {String? text, String? language, String? assetId}) =>
      _api.searchSmart(
        SmartSearchDto(
          query: _present(text),
          language: _present(language),
          queryAssetId: _present(assetId),
          filter: Optional.present(_lockedFilter()),
          cursor: _present(cursor),
          size: const Optional.present(pageSize),
          albumIds: const Optional.absent(),
          personIds: const Optional.absent(),
          tagIds: const Optional.absent(),
        ),
      );

  static SearchFilter _lockedFilter({String? nameOrPath}) => SearchFilter(
    visibility: Optional.present(
      EnumFilterAssetVisibility(
        eq: const Optional.present(AssetVisibility.locked),
        in_: const Optional.absent(),
        notIn: const Optional.absent(),
      ),
    ),
    // A filter takes in the trash unless told not to
    trashedAt: Optional.present(DateFilterNullable(eq: const Optional.present(null))),
    or: nameOrPath == null
        ? const Optional.absent()
        : Optional.present([
            SearchFilterBranch(originalFileName: _contains(nameOrPath)),
            SearchFilterBranch(originalPath: _contains(nameOrPath)),
          ]),
  );

  static Optional<StringPatternFilter> _contains(String text) => Optional.present(
    StringPatternFilter(like: Optional.present(text), in_: const Optional.absent(), notIn: const Optional.absent()),
  );

  static Optional<T?> _present<T extends Object>(T? value) =>
      value == null ? const Optional.absent() : Optional.present(value);
}
