import 'dart:math' as math;

import 'package:collection/collection.dart';
import 'package:immich_mobile/data/db/main/dao/search_library.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/exact_filter.model.dart';
import 'package:immich_mobile/domain/models/person.model.dart';
import 'package:immich_mobile/domain/models/photo_library.model.dart';
import 'package:immich_mobile/domain/services/search_parser.dart';
import 'package:immich_mobile/domain/utils/photo_name.dart';
import 'package:immich_mobile/domain/utils/regions.dart';
import 'package:immich_mobile/domain/utils/search_names.dart';
import 'package:immich_mobile/domain/utils/typed_dates.dart';
import 'package:immich_mobile/domain/utils/typed_words.dart';
import 'package:immich_mobile/domain/utils/wall_dates.dart';

/// A filter to offer for typed text, and the text left to search for once it is tapped.
typedef FilterSuggestion = ({ExactFilter filter, String leftover});

/// Suggests filters for what is being typed, and finds the photos that pass them.
class ExactFilterService {
  static const _mostSuggested = 8;
  static const _mostPlaces = 4;
  static const _mostPeople = 3;

  /// The filters that need no name, with the words for each.
  static final named = <ExactFilter, List<String>>{
    const PhotoTypeFilter(PhotoType.photo): ['photos', 'pictures', 'pics', 'images'],
    const PhotoTypeFilter(PhotoType.video): ['videos', 'clips', 'movies'],
    const PhotoTypeFilter(PhotoType.panorama): ['panoramas', 'panos', 'panoramic'],
    const CameraModeFilter(CameraMode.night): ['night sight', 'night mode'],
    const CameraModeFilter(CameraMode.portrait): ['portraits', 'portrait mode'],
    const CameraModeFilter(CameraMode.longExposure): ['long exposures'],
    const EditedFilter(isEdited: true): ['edited', 'edits', 'exports'],
    const EditedFilter(isEdited: false): ['not edited', 'unedited', 'without edits', 'no edits'],
    const HeartedFilter(isHearted: true): ['hearted', 'hearts', 'favourites', 'favorites', 'faves', 'favs', 'liked'],
    const HeartedFilter(isHearted: false): [
      'not hearted', 'unhearted', 'not favourites', 'not favorites', 'not liked', //
    ],
  };

  static const _dates = [
    'january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', //
    'november', 'december', 'spring', 'summer', 'autumn', 'winter', 'today', 'yesterday', 'this week', //
    'this month', 'this year', 'last week', 'last weekend', 'last month', 'last year', //
    'last spring', 'last summer', 'last autumn', 'last winter',
  ];

  final SearchLibraryDao _library;
  final Future<List<Region>> Function() _loadRegions;
  final DateTime Function() _now;

  ({PhotoLibrary library, List<(String, String)> people, SearchNames names})? _names;
  Future<List<({String key, Region region})>>? _regions;

  ExactFilterService(this._library, this._loadRegions, {this._now = DateTime.now});

  /// The photos that pass every one of [filters].
  ///
  /// A stack goes by its cover alone, whatever the filter. That is the photo its tile shows, so what is listed always
  /// agrees with the heart and labels on it, and an unhearted camera JPG under a hearted export is not "not hearted".
  Future<Set<String>> photosPassing(Set<ExactFilter> filters) async {
    final library = await _library.getLibrary();
    final showing = await Future.wait([
      for (final person in filters.whereType<PersonFilter>()) _library.getPhotoIdsOf(person.personIds),
    ]);
    final places = filters.whereType<PlaceFilter>();
    final modes = filters.whereType<CameraModeFilter>();
    final dates = filters.whereType<DateFilter>().map((date) => date.rule).toList();
    final others = filters.where(
      (filter) =>
          filter is! PersonFilter && filter is! PlaceFilter && filter is! CameraModeFilter && filter is! DateFilter,
    );
    bool passes(LibraryPhoto photo) =>
        others.every((filter) => _matches(library, photo, filter)) &&
        (places.isEmpty || places.any((place) => _matches(library, photo, place))) &&
        (modes.isEmpty || modes.any((mode) => _matches(library, photo, mode))) &&
        DateRule.allow(dates, (rule) => rule.contains(photo.localTime, southern: library.isSouthern(photo))) &&
        showing.every((ids) => ids.contains(photo.id));
    return {
      for (final photo in library.photos)
        if (photo.isStackCover && passes(photo)) photo.id,
    };
  }

  /// The filters [text] could mean, best first, without those [applied]. Those that need no name if nothing is typed.
  Future<List<FilterSuggestion>> suggest(String text, {Set<ExactFilter> applied = const {}}) async {
    final words = wordsOf(text);
    if (words.isEmpty) {
      return [
        for (final filter in named.keys)
          if (!applied.contains(filter)) (filter: filter, leftover: ''),
      ];
    }

    final library = await _library.getLibrary();
    final names = await _namesIn(library);
    for (var start = 0; start < words.length; start++) {
      final filters = await _filtersFor(words.sublist(start), text, library, names);
      if (filters.isNotEmpty) {
        final leftover = SearchParser.leftoverBefore(text, words, start);
        return [
          for (final filter in filters.whereNot(applied.contains).take(_mostSuggested))
            (filter: filter, leftover: leftover),
        ];
      }
    }
    return const [];
  }

  Future<List<ExactFilter>> _filtersFor(
    List<TypedWord> words,
    String text,
    PhotoLibrary library,
    SearchNames names,
  ) async {
    final typed = words.map((word) => word.plain).join(' ');
    final found = <ExactFilter, int>{};
    void add(ExactFilter filter, String key) {
      final rank = _rankOf(key, typed);
      if (rank != null) {
        found[filter] = math.min(rank, found[filter] ?? rank);
      }
    }

    final people = <String, (int, Set<String>)>{};
    for (final (key, meanings) in names.entries) {
      final rank = _rankOf(key, typed);
      if (rank == null) {
        continue;
      }
      for (final place in [
        ...meanings.countries.map(PlaceFilter.country),
        ...meanings.states.map(PlaceFilter.state),
        ...meanings.cities.map(PlaceFilter.city),
      ]) {
        add(place, key);
      }
      if (meanings.groupName case final name?) {
        add(PlaceFilter.countries(name, meanings.grouped), key);
      }
      for (final person in meanings.people) {
        final (best, ids) = people[person.name] ?? (rank, <String>{});
        people[person.name] = (math.min(rank, best), ids..add(person.id));
      }
    }
    for (final MapEntry(key: name, value: (rank, ids)) in people.entries) {
      found[PersonFilter(name, ids)] = rank;
    }
    for (final (:key, :region) in await (_regions ??= _loadRegionKeys())) {
      add(PlaceFilter.region(region), key);
    }
    for (final MapEntry(key: filter, value: keys) in named.entries) {
      for (final key in keys) {
        add(filter, key);
      }
    }
    _addDates(words, text, found);

    final ordered = found.keys.sorted((a, b) {
      final byRank = found[a]! - found[b]!;
      return byRank != 0 ? byRank : _kindOrder(a) - _kindOrder(b);
    });
    return _inLibrary(ordered, library);
  }

  void _addDates(List<TypedWord> words, String text, Map<ExactFilter, int> found) {
    final typed = words.map((word) => word.plain).join(' ');
    final completions = _dates.where((date) => typed.length > 1 && date.startsWith(typed)).toList();
    final whole = DateReader([for (final word in words) word.plain], _now()).read(0);
    if (whole != null && whole.length == words.length && completions.isEmpty) {
      found[DateFilter(text.substring(words.first.start, words.last.end), whole.rule)] = 0;
    }
    for (final date in completions) {
      final rule = DateReader(date.split(' '), _now()).read(0)!.rule;
      found[DateFilter(date, rule)] = date == typed ? 0 : 1;
    }
  }

  /// [filters] with a photo that passes, and no more of a kind than there is room for.
  Future<List<ExactFilter>> _inLibrary(List<ExactFilter> filters, PhotoLibrary library) async {
    final shown = <ExactFilter>[];
    var (places, people) = (0, 0);
    for (final filter in filters) {
      if ((filter is PlaceFilter && places == _mostPlaces) || (filter is PersonFilter && people == _mostPeople)) {
        continue;
      }
      final hasPhotos = switch (filter) {
        PlaceFilter() || DateFilter() => _shownIn(library).any((photo) => _matches(library, photo, filter)),
        PersonFilter() => await _isShown(filter, library),
        _ => true,
      };
      if (hasPhotos) {
        shown.add(filter);
        places += filter is PlaceFilter ? 1 : 0;
        people += filter is PersonFilter ? 1 : 0;
      }
    }
    return shown;
  }

  Future<bool> _isShown(PersonFilter person, PhotoLibrary library) async {
    final ids = await _library.getPhotoIdsOf(person.personIds);
    return _shownIn(library).any((photo) => ids.contains(photo.id));
  }

  static Iterable<LibraryPhoto> _shownIn(PhotoLibrary library) =>
      library.photos.where((photo) => photo.isStackCover && photo.visibility == AssetVisibility.timeline);

  Future<SearchNames> _namesIn(PhotoLibrary library) async {
    final people = await _library.getPeople();
    final known = [for (final Person(:id, :name) in people) (id, name)];
    final last = _names;
    if (last != null && identical(last.library, library) && const ListEquality<Object>().equals(last.people, known)) {
      return last.names;
    }
    final names = SearchNames(places: _shownIn(library).map((photo) => photo.place).nonNulls, people: people);
    _names = (library: library, people: known, names: names);
    return names;
  }

  Future<List<({String key, Region region})>> _loadRegionKeys() async => [
    for (final region in await _loadRegions())
      for (final name in region.names) (key: nameKey(name), region: region),
  ];

  /// How well [typed] fits [key]: all of it, its start, or the start of a later word. Null if it doesn't.
  static int? _rankOf(String key, String typed) => key == typed
      ? 0
      : key.startsWith(typed)
      ? 1
      : key.contains(' $typed')
      ? 2
      : null;

  static int _kindOrder(ExactFilter filter) => switch (filter) {
    PlaceFilter(:final level) => level.index,
    PersonFilter() => 10,
    DateFilter() => 11,
    PhotoTypeFilter() => 12,
    CameraModeFilter() => 13,
    EditedFilter() => 14,
    HeartedFilter() => 15,
  };

  static bool _matches(PhotoLibrary library, LibraryPhoto photo, ExactFilter filter) => switch (filter) {
    PlaceFilter(:final contains) => photo.place != null && contains(photo.place!),
    PersonFilter() => throw ArgumentError('Who a photo shows is not in the library'),
    DateFilter(:final rule) => rule.contains(photo.localTime, southern: library.isSouthern(photo)),
    PhotoTypeFilter(type: PhotoType.photo) => photo.type == AssetType.image,
    PhotoTypeFilter(type: PhotoType.video) => photo.type == AssetType.video,
    PhotoTypeFilter(type: PhotoType.panorama) => photo.cameraMode == CameraMode.panorama,
    CameraModeFilter(:final mode) => photo.cameraMode == mode,
    EditedFilter(:final isEdited) => photo.isAnEdit == isEdited,
    HeartedFilter(:final isHearted) => photo.isFavorite == isHearted,
  };
}
