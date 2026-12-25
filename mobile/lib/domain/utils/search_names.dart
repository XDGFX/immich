import 'dart:math' as math;

import 'package:immich_mobile/domain/models/person.model.dart';
import 'package:immich_mobile/domain/models/search_term.model.dart';
import 'package:immich_mobile/domain/utils/place_names.dart';
import 'package:immich_mobile/domain/utils/regions.dart';
import 'package:immich_mobile/domain/utils/typed_words.dart';

/// Everything one name stands for.
class NameMeanings {
  final Set<String> countries = {};
  final Set<String> states = {};
  final Set<String> cities = {};
  final List<Region> regions = [];

  /// Countries of the part of the world with this name.
  final Set<String> grouped = {};
  String? groupName;
  final List<Person> people = [];

  /// The country if there is one, or else every smaller place of the name.
  PlaceTerm? placeTerm(String words) {
    final stored = [...countries, ...states, ...cities];
    if (stored.isEmpty && regions.isEmpty && grouped.isEmpty) {
      return null;
    }
    return PlaceTerm(
      words: words,
      label: stored.firstOrNull ?? groupName ?? regions.first.names.first,
      contains: countries.isNotEmpty ? (place) => countries.contains(place.country) : _containsSmaller,
    );
  }

  PersonTerm? personTerm(String words) => people.isEmpty
      ? null
      : PersonTerm(words: words, label: people.length == 1 ? people.first.name : words, people: people);

  bool _containsSmaller(PhotoPlace place) =>
      states.contains(place.state) ||
      cities.contains(place.city) ||
      grouped.contains(place.country) ||
      regions.any((region) => region.containsPlace(place));
}

/// The names of the places and people in the library, with the other names people type for them.
class SearchNames {
  static final _countryNames = _byName(countryNames);
  static final _stateNames = _byName(stateNames);
  static final _cityNames = _byName(cityNames);

  final Map<String, NameMeanings> _meanings = {};

  /// How many words the longest name has.
  int longest = 1;

  /// [regions] are those with a photo in them.
  SearchNames({
    Iterable<PhotoPlace> places = const [],
    Iterable<Person> people = const [],
    Iterable<Region> regions = const [],
  }) {
    final countries = places.map((place) => place.country).nonNulls.toSet();
    for (final country in countries) {
      _add(_namesOf(country, _countryNames), (meanings) => meanings.countries.add(country));
    }
    for (final group in countryGroups) {
      final members = group.countries.map(nameKey).toSet();
      final stored = countries.where((country) => _namesOf(country, _countryNames).map(nameKey).any(members.contains));
      if (stored.isNotEmpty) {
        _add(
          group.names,
          (meanings) => meanings
            ..groupName = group.names.first
            ..grouped.addAll(stored),
        );
      }
    }
    for (final state in places.map((place) => place.state).nonNulls.toSet()) {
      _add(_namesOf(state, _stateNames), (meanings) => meanings.states.add(state));
    }
    for (final city in places.map((place) => place.city).nonNulls.toSet()) {
      _add(_namesOf(city, _cityNames), (meanings) => meanings.cities.add(city));
    }
    for (final region in regions) {
      _add(region.names, (meanings) => meanings.regions.add(region));
    }
    for (final person in people) {
      final first = wordsOf(person.name).firstOrNull;
      _add([person.name, if (first != null) first.raw], (meanings) => meanings.people.add(person));
    }
  }

  /// What [key], from [nameKey], stands for.
  NameMeanings? operator [](String key) => _meanings[key];

  Iterable<(String key, NameMeanings meanings)> get entries =>
      _meanings.entries.map((entry) => (entry.key, entry.value));

  void _add(Iterable<String> names, void Function(NameMeanings meanings) add) {
    final keys = names.map(nameKey).toSet();
    keys.addAll(keys.where((key) => key.startsWith('the ')).map((key) => key.substring(4)).toList());
    for (final key in keys.where((key) => key.isNotEmpty)) {
      add(_meanings.putIfAbsent(key, NameMeanings.new));
      longest = math.max(longest, ' '.allMatches(key).length + 1);
    }
  }

  static Iterable<String> _namesOf(String stored, Map<String, List<String>> known) => {
    stored,
    ...?known[nameKey(stored)],
  };

  static Map<String, List<String>> _byName(List<List<String>> places) => {
    for (final names in places)
      for (final name in names) nameKey(name): names,
  };
}
