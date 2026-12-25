import 'package:immich_mobile/domain/models/person.model.dart';
import 'package:immich_mobile/domain/utils/wall_dates.dart';

/// Where a photo was taken, as far as its file says.
class PhotoPlace {
  final String? city;
  final String? state;
  final String? country;
  final double? latitude;
  final double? longitude;

  const PhotoPlace({this.city, this.state, this.country, this.latitude, this.longitude});
}

/// Something understood in the typed text of a search.
sealed class SearchTerm {
  /// The words it was understood from, as typed.
  final String words;
  final String label;

  const SearchTerm({required this.words, required this.label});
}

class PlaceTerm extends SearchTerm {
  final bool Function(PhotoPlace place) contains;

  const PlaceTerm({required super.words, required super.label, required this.contains});
}

/// One name, which more than one person in the library may have.
class PersonTerm extends SearchTerm {
  final List<Person> people;

  const PersonTerm({required super.words, required super.label, required this.people});
}

class DateTerm extends SearchTerm {
  final DateRule rule;

  const DateTerm({required super.words, required super.label, required this.rule});
}

class FavouriteTerm extends SearchTerm {
  const FavouriteTerm({required super.words, required super.label});
}

class MediaTerm extends SearchTerm {
  final bool isVideo;

  const MediaTerm({required super.words, required super.label, required this.isVideo});
}
