import 'package:freezed_annotation/freezed_annotation.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/exact_filter.model.dart' show ExactFilter;
import 'package:immich_mobile/domain/models/person.model.dart';
import 'package:immich_mobile/domain/models/tag.model.dart';
import 'package:immich_mobile/domain/utils/wall_dates.dart';
import 'package:immich_mobile/utils/option.dart';

part 'search_filter.model.freezed.dart';

@freezed
abstract class SearchLocationFilter with _$SearchLocationFilter {
  const SearchLocationFilter._();

  const factory SearchLocationFilter({String? country, String? state, String? city}) = _SearchLocationFilter;
}

@freezed
abstract class SearchCameraFilter with _$SearchCameraFilter {
  const SearchCameraFilter._();

  const factory SearchCameraFilter({String? make, String? model}) = _SearchCameraFilter;
}

@freezed
abstract class SearchDateFilter with _$SearchDateFilter {
  const SearchDateFilter._();

  const factory SearchDateFilter({DateTime? takenBefore, DateTime? takenAfter}) = _SearchDateFilter;

  /// The dates picked, on the clock where each photo was taken, or null for any.
  WallSpan? get span => takenAfter == null && takenBefore == null ? null : WallSpan.picked(takenAfter, takenBefore);
}

@freezed
abstract class SearchRatingFilter with _$SearchRatingFilter {
  const SearchRatingFilter._();

  /// [rating]: none = no filter; some(null) = filter for unrated; some(1-5) = filter for that rating
  // TODO(agg23): Switch to enum
  const factory SearchRatingFilter({@Default(Option.none()) Option<int?> rating}) = _SearchRatingFilter;
}

@freezed
abstract class SearchDisplayFilters with _$SearchDisplayFilters {
  const factory SearchDisplayFilters({required bool isNotInAlbum, required bool isArchive, required bool isFavorite}) =
      _SearchDisplayFilters;
}

@freezed
abstract class SearchFilter with _$SearchFilter {
  const SearchFilter._();

  const factory SearchFilter({
    String? context,

    /// Words of [context] to leave as words, whatever they could mean.
    @Default({}) Set<String> dismissedTerms,

    /// Tapped among the suggestions.
    @Default({}) Set<ExactFilter> exactFilters,
    String? filename,
    String? description,
    String? ocr,
    String? language,
    String? assetId,
    Set<Tag>? tags,
    required Set<Person> people,
    required SearchLocationFilter location,
    required SearchCameraFilter camera,
    required SearchDateFilter date,
    required SearchRatingFilter rating,
    required SearchDisplayFilters display,
    required AssetType mediaType,
  }) = _SearchFilter;

  /// Whether results come ranked by what the photos show, rather than matched on their details.
  bool get isSmart => (context?.isNotEmpty ?? false) || (assetId?.isNotEmpty ?? false);

  /// Whether there are words to search for, or a photo to match.
  bool get hasWords => isSmart || [filename, description, ocr].any((text) => text?.isNotEmpty ?? false);

  bool get isEmpty {
    return exactFilters.isEmpty &&
        (context == null || (context != null && context!.isEmpty)) &&
        (filename == null || (filename!.isEmpty)) &&
        (description == null || (description!.isEmpty)) &&
        (assetId == null || (assetId!.isEmpty)) &&
        (ocr == null || (ocr!.isEmpty)) &&
        (tags?.isEmpty ?? true) &&
        people.isEmpty &&
        location.country == null &&
        location.state == null &&
        location.city == null &&
        camera.make == null &&
        camera.model == null &&
        date.takenBefore == null &&
        date.takenAfter == null &&
        display.isNotInAlbum == false &&
        display.isArchive == false &&
        display.isFavorite == false &&
        rating.rating.isNone &&
        mediaType == AssetType.other;
  }
}
