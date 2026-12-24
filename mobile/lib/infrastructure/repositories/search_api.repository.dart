import 'dart:convert';

import 'package:immich_mobile/data/server/api_repository.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart' hide AssetVisibility;
import 'package:immich_mobile/models/search/search_filter.model.dart';
import 'package:immich_mobile/utils/option.dart';
import 'package:openapi/api.dart' hide SearchFilter;
import 'package:openapi/api.dart' as api show SearchFilter;

class SearchApiRepository extends ApiRepository {
  static const smartPageSize = 100;

  final SearchApi _api;
  final SystemConfigApi _systemConfigApi;

  const SearchApiRepository(this._api, this._systemConfigApi);

  /// The page of results that [page], from the page before, points to. Null for the first.
  Future<SearchResponseDto?> search(SearchFilter filter, String? page) {
    final type = _typeOf(filter);
    final tagIds = filter.tags == null
        ? const Optional<List<String>>.absent()
        : Optional.present(filter.tags!.map((tag) => tag.id).toList());

    if (filter.isSmart) {
      return _searchSmart(filter, cursor: page, size: smartPageSize);
    }

    return _api.searchAssets(
      MetadataSearchDto(
        originalFileName: filter.filename != null && filter.filename!.isNotEmpty
            ? Optional.present(filter.filename)
            : const Optional.absent(),
        country: filter.location.country == null ? const Optional.absent() : Optional.present(filter.location.country),
        description: filter.description != null && filter.description!.isNotEmpty
            ? Optional.present(filter.description)
            : const Optional.absent(),
        ocr: filter.ocr != null && filter.ocr!.isNotEmpty ? Optional.present(filter.ocr) : const Optional.absent(),
        state: filter.location.state == null ? const Optional.absent() : Optional.present(filter.location.state),
        city: filter.location.city == null ? const Optional.absent() : Optional.present(filter.location.city),
        make: filter.camera.make == null ? const Optional.absent() : Optional.present(filter.camera.make),
        model: filter.camera.model == null ? const Optional.absent() : Optional.present(filter.camera.model),
        takenAfter: filter.date.takenAfter == null ? const Optional.absent() : Optional.present(filter.date.takenAfter),
        takenBefore: filter.date.takenBefore == null
            ? const Optional.absent()
            : Optional.present(filter.date.takenBefore),
        visibility: Optional.present(filter.display.isArchive ? AssetVisibility.archive : AssetVisibility.timeline),
        rating: filter.rating.rating.toOptional(),
        isFavorite: filter.display.isFavorite ? const Optional.present(true) : const Optional.absent(),
        isNotInAlbum: filter.display.isNotInAlbum ? const Optional.present(true) : const Optional.absent(),
        personIds: Optional.present(filter.people.map((e) => e.id).toList()),
        tagIds: tagIds,
        type: type == null ? const Optional.absent() : Optional.present(type),
        page: Optional.present(page == null ? 1 : int.parse(page)),
        size: const Optional.present(1000),
      ),
    );
  }

  /// The closest [size] photos that are further than [distance] from what [filter] asks for.
  ///
  /// The server documents no format for its cursors; this is the one v4.0.0 reads.
  Future<SearchResponseDto?> searchSmartBeyond(SearchFilter filter, double distance, {required int size}) =>
      _searchSmart(
        filter,
        cursor: base64Url.encode(utf8.encode(jsonEncode({'distance': distance}))).replaceAll('=', ''),
        size: size,
      );

  /// How far the last photo before a smart search's [cursor] is from what was asked for, if the cursor says.
  static double? distanceOfCursor(String cursor) {
    try {
      final position = jsonDecode(utf8.decode(base64Url.decode(base64Url.normalize(cursor))));
      return position is Map && position['distance'] is num ? (position['distance'] as num).toDouble() : null;
    } on FormatException {
      return null;
    }
  }

  /// The model the server compares photos and text with. Only an admin may ask.
  Future<String?> getSmartSearchModel() async => (await _systemConfigApi.getConfig())?.machineLearning.clip.modelName;

  Future<SearchResponseDto?> _searchSmart(SearchFilter filter, {required String? cursor, required int size}) =>
      _api.searchSmart(
        SmartSearchDto(
          query: _present(filter.context),
          queryAssetId: _present(filter.assetId),
          language: _present(filter.language),
          filter: Optional.present(_filterDto(filter)),
          cursor: _present(cursor),
          size: Optional.present(size),
          // These default to empty lists, and the server refuses any of the older fields beside a filter.
          albumIds: const Optional.absent(),
          personIds: const Optional.absent(),
          tagIds: const Optional.absent(),
        ),
      );

  static api.SearchFilter _filterDto(SearchFilter filter) {
    final type = _typeOf(filter);
    final (takenAfter, takenBefore) = (filter.date.takenAfter, filter.date.takenBefore);
    return api.SearchFilter(
      country: _equals(filter.location.country),
      state: _equals(filter.location.state),
      city: _equals(filter.location.city),
      make: _equals(filter.camera.make),
      model: _equals(filter.camera.model),
      takenAt: takenAfter == null && takenBefore == null
          ? const Optional.absent()
          : Optional.present(DateFilter(gte: _present(takenAfter), lte: _present(takenBefore))),
      // Unlike the older fields, a filter takes in the trash unless told not to.
      trashedAt: Optional.present(DateFilterNullable(eq: const Optional.present(null))),
      visibility: Optional.present(
        EnumFilterAssetVisibility(
          eq: Optional.present(filter.display.isArchive ? AssetVisibility.archive : AssetVisibility.timeline),
          in_: const Optional.absent(),
          notIn: const Optional.absent(),
        ),
      ),
      rating: switch (filter.rating.rating) {
        None() => const Optional.absent(),
        Some(:final value) => Optional.present(
          NumberFilterNullable(
            eq: Optional.present(value?.toDouble()),
            in_: const Optional.absent(),
            notIn: const Optional.absent(),
          ),
        ),
      },
      isFavorite: filter.display.isFavorite ? Optional.present(BoolFilter(eq: true)) : const Optional.absent(),
      hasAlbums: filter.display.isNotInAlbum ? Optional.present(BoolFilter(eq: false)) : const Optional.absent(),
      personIds: _all(filter.people.map((person) => person.id)),
      tagIds: _all((filter.tags ?? const {}).map((tag) => tag.id)),
      type: type == null
          ? const Optional.absent()
          : Optional.present(
              EnumFilterAssetType(
                eq: Optional.present(type),
                in_: const Optional.absent(),
                notIn: const Optional.absent(),
              ),
            ),
      or: const Optional.absent(),
    );
  }

  static AssetTypeEnum? _typeOf(SearchFilter filter) => switch (filter.mediaType) {
    AssetType.image => AssetTypeEnum.IMAGE,
    AssetType.video => AssetTypeEnum.VIDEO,
    _ => null,
  };

  static Optional<T?> _present<T>(T? value) => value == null ? const Optional.absent() : Optional.present(value);

  static Optional<StringFilterNullable?> _equals(String? value) => value == null
      ? const Optional.absent()
      : Optional.present(
          StringFilterNullable(
            eq: Optional.present(value),
            in_: const Optional.absent(),
            notIn: const Optional.absent(),
          ),
        );

  static Optional<IdsFilter?> _all(Iterable<String> ids) => ids.isEmpty
      ? const Optional.absent()
      : Optional.present(
          IdsFilter(all: Optional.present(ids.toList()), any: const Optional.absent(), none: const Optional.absent()),
        );

  Future<List<String>?> getSearchSuggestions(
    SearchSuggestionType type, {
    String? country,
    String? state,
    String? make,
    String? model,
  }) => _api.getSearchSuggestions(type, country: country, state: state, make: make, model: model);
}
