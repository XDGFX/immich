import 'package:immich_mobile/domain/models/search_term.model.dart';
import 'package:immich_mobile/domain/utils/photo_name.dart';
import 'package:immich_mobile/domain/utils/regions.dart';
import 'package:immich_mobile/domain/utils/wall_dates.dart';

/// A filter tapped among the suggestions, which leaves out every photo not known to match.
sealed class ExactFilter {
  const ExactFilter();

  /// What tells this from the others of its kind.
  Object get _value;

  /// Whether a photo can only ever match one of its kind, so that tapping another replaces it.
  bool get isOneOfAKind => false;

  @override
  bool operator ==(Object other) => other is ExactFilter && other.runtimeType == runtimeType && other._value == _value;

  @override
  int get hashCode => Object.hash(runtimeType, _value);
}

/// In the order they are suggested.
enum PlaceLevel { country, state, region, city }

class PlaceFilter extends ExactFilter {
  final PlaceLevel level;
  final String name;

  /// The country of a state or city, which another country may have one of the same name.
  final String? country;
  final bool Function(PhotoPlace place) contains;

  const PlaceFilter._(this.level, this.name, this.contains, {this.country});

  PlaceFilter.country(String name) : this._(PlaceLevel.country, name, (place) => place.country == name);

  PlaceFilter.state(String name, String? country)
    : this._(PlaceLevel.state, name, (place) => place.state == name && place.country == country, country: country);

  PlaceFilter.city(String name, String? country)
    : this._(PlaceLevel.city, name, (place) => place.city == name && place.country == country, country: country);

  PlaceFilter.region(Region region) : this._(PlaceLevel.region, region.names.first, region.containsPlace);

  /// A part of the world made up of [countries].
  PlaceFilter.countries(String name, Set<String> countries)
    : this._(PlaceLevel.region, name, (place) => countries.contains(place.country));

  @override
  Object get _value => (level, name, country);
}

/// Everyone in the library with one name.
class PersonFilter extends ExactFilter {
  final String name;
  final Set<String> personIds;

  const PersonFilter(this.name, this.personIds);

  @override
  Object get _value => name;
}

class DateFilter extends ExactFilter {
  final String label;
  final DateRule rule;

  const DateFilter(this.label, this.rule);

  @override
  Object get _value => label.toLowerCase();
}

enum PhotoType { photo, video, panorama }

class PhotoTypeFilter extends ExactFilter {
  final PhotoType type;

  const PhotoTypeFilter(this.type);

  @override
  Object get _value => type;

  @override
  bool get isOneOfAKind => true;
}

class CameraModeFilter extends ExactFilter {
  final CameraMode mode;

  const CameraModeFilter(this.mode);

  @override
  Object get _value => mode;
}

class EditedFilter extends ExactFilter {
  final bool isEdited;

  const EditedFilter({required this.isEdited});

  @override
  Object get _value => isEdited;

  @override
  bool get isOneOfAKind => true;
}

class HeartedFilter extends ExactFilter {
  final bool isHearted;

  const HeartedFilter({required this.isHearted});

  @override
  Object get _value => isHearted;

  @override
  bool get isOneOfAKind => true;
}

extension ExactFilterSet on Set<ExactFilter> {
  /// These with [filter] tapped too.
  Set<ExactFilter> adding(ExactFilter filter) => {
    for (final other in this)
      if (!filter.isOneOfAKind || other.runtimeType != filter.runtimeType) other,
    filter,
  };
}
