import 'dart:convert';

import 'package:immich_mobile/data/server/api_repository.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart' hide AssetVisibility;
import 'package:immich_mobile/domain/models/search_narrowing.model.dart';
import 'package:immich_mobile/domain/utils/wall_dates.dart';
import 'package:immich_mobile/models/search/search_filter.model.dart';
import 'package:immich_mobile/utils/option.dart';
import 'package:openapi/api.dart' hide SearchFilter;
import 'package:openapi/api.dart' as api show SearchFilter;

class SearchApiRepository extends ApiRepository {
  static const smartPageSize = 100;

  /// The most values to send in a filter, well under the 65,535 the server's database takes.
  static const _maxValues = 20000;

  final SearchApi _api;
  final SystemConfigApi _systemConfigApi;

  const SearchApiRepository(this._api, this._systemConfigApi);

  /// The page of results that [page], from the page before, points to. Null for the first. [narrowing] and [size] are
  /// for a smart search.
  Future<SearchResponseDto?> search(
    SearchFilter filter,
    String? page, {
    SearchNarrowing? narrowing,
    int size = smartPageSize,
  }) {
    final taken = filter.date.span?.anywhere;
    final type = _typeOf(filter);
    final tagIds = filter.tags == null
        ? const Optional<List<String>>.absent()
        : Optional.present(filter.tags!.map((tag) => tag.id).toList());

    if (filter.isSmart) {
      return _searchSmart(filter, narrowing, cursor: page, size: size);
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
        takenAfter: _present(taken?.start),
        takenBefore: _present(taken?.end),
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
  Future<SearchResponseDto?> searchSmartBeyond(
    SearchFilter filter,
    double distance, {
    required int size,
    SearchNarrowing? narrowing,
  }) => _searchSmart(
    filter,
    narrowing,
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

  Future<SearchResponseDto?> _searchSmart(
    SearchFilter filter,
    SearchNarrowing? narrowing, {
    required String? cursor,
    required int size,
  }) => _api.searchSmart(
    SmartSearchDto(
      query: _present(filter.context),
      queryAssetId: _present(filter.assetId),
      language: _present(filter.language),
      filter: Optional.present(_filterDto(filter, narrowing)),
      cursor: _present(cursor),
      size: Optional.present(size),
      // These default to empty lists, and the server refuses any of the older fields beside a filter.
      albumIds: const Optional.absent(),
      personIds: const Optional.absent(),
      tagIds: const Optional.absent(),
    ),
  );

  static api.SearchFilter _filterDto(SearchFilter filter, SearchNarrowing? narrowing) {
    final type = _typeOf(filter);
    final picked = filter.date.span;
    final dates = picked == null ? narrowing?.dates ?? const <WallSpan>[] : [picked];
    final personIds = narrowing?.personIds ?? const {};
    // The town list goes out once for each date, and the phone sorts out the places anyway.
    final place = narrowing?.place;
    final fits = place == null || dates.length * (place.cities.length + place.countries.length) <= _maxValues;
    final photoIds = narrowing?.photoIds ?? const {};
    final branches = photoIds.isEmpty
        ? _branches(dates.length > 1 ? dates : const [], fits ? place : null)
        : [for (final id in photoIds) SearchFilterBranch(id: Optional.present(IdFilter(eq: Optional.present(id))))];
    return api.SearchFilter(
      country: _equals(filter.location.country),
      state: _equals(filter.location.state),
      city: _equals(filter.location.city),
      make: _equals(filter.camera.make),
      model: _equals(filter.camera.model),
      takenAt: dates.length == 1 ? _takenIn(dates.single) : const Optional.absent(),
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
      personIds: personIds.isEmpty
          ? _all(filter.people.map((person) => person.id))
          : Optional.present(
              IdsFilter(
                any: Optional.present(personIds.toList()),
                all: const Optional.absent(),
                none: const Optional.absent(),
              ),
            ),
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
      or: branches.isEmpty ? const Optional.absent() : Optional.present(branches),
    );
  }

  /// One branch for each way to fit both, as the server takes a single list of them. None if there is nothing to fit.
  static List<SearchFilterBranch> _branches(List<WallSpan> dates, PlaceNarrowing? place) {
    final placed = [
      if (place == null)
        SearchFilterBranch()
      else ...[
        if (place.cities.isNotEmpty) SearchFilterBranch(city: _in(place.cities)),
        if (place.countries.isNotEmpty) SearchFilterBranch(country: _in(place.countries)),
        SearchFilterBranch(
          country: Optional.present(
            StringFilterNullable(
              eq: const Optional.present(null),
              in_: const Optional.absent(),
              notIn: const Optional.absent(),
            ),
          ),
        ),
      ],
    ];
    return dates.isEmpty
        ? [if (place != null) ...placed]
        : [
            for (final span in dates)
              for (final branch in placed)
                SearchFilterBranch(city: branch.city, country: branch.country, takenAt: _takenIn(span)),
          ];
  }

  /// The server only knows when a photo was taken in UTC, so this asks for a day more each way.
  static Optional<DateFilter?> _takenIn(WallSpan span) {
    final WallSpan(:start, :end) = span.anywhere;
    return Optional.present(DateFilter(gte: Optional.present(start), lte: Optional.present(end)));
  }

  static Optional<StringFilterNullable?> _in(Set<String> values) =>
      Optional.present(StringFilterNullable(in_: Optional.present(values.toList()), notIn: const Optional.absent()));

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
