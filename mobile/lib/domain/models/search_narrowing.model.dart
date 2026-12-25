import 'package:immich_mobile/domain/utils/wall_dates.dart';

/// Photos in any of these towns and countries, or with no location at all.
typedef PlaceNarrowing = ({Set<String> cities, Set<String> countries});

/// What typed terms ask of the server beyond what a search's filter can hold.
class SearchNarrowing {
  /// Photos taken in any of these, if there are any.
  final List<WallSpan> dates;

  /// Whether a photo with this id and time on its own clock is wanted. Exact, where [dates] is sent a day wider.
  final bool Function(String id, DateTime localTime)? isWanted;

  final PlaceNarrowing? place;

  /// Photos showing any of these people.
  final Set<String> personIds;

  /// These photos only, if there are any. [dates] and [place] aren't sent with them.
  final Set<String> photoIds;

  const SearchNarrowing({
    this.dates = const [],
    this.isWanted,
    this.place,
    this.personIds = const {},
    this.photoIds = const {},
  });

  /// The same, for photos of [place] and [personIds] only.
  SearchNarrowing to({PlaceNarrowing? place, Set<String> personIds = const {}}) =>
      SearchNarrowing(dates: dates, isWanted: isWanted, place: place, personIds: personIds, photoIds: photoIds);
}
