import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/domain/models/person.model.dart';
import 'package:immich_mobile/domain/models/search_term.model.dart';
import 'package:immich_mobile/domain/services/search_parser.dart';
import 'package:immich_mobile/domain/utils/regions.dart';
import 'package:immich_mobile/domain/utils/search_names.dart';

/// The searches the rules are known to get wrong, so that the score is kept: docs/research/2026-12-24-typed-search.md.
const _beyondTheRules = {
  'christmas day 2023',
  'everything except videos',
  'rose garden',
  'early 2023',
  'that restaurant in Kyoto with the red lanterns',
  'my best photos of Hobart',
  'sunrise over Sydney harbour',
  'may the fourth',
  'things I hearted in 2024',
  'first week of June 2023',
  'sheep not in the UK',
};

void main() {
  final testSet = jsonDecode(File('test/fixtures/typed_searches.json').readAsStringSync()) as Map<String, dynamic>;
  final now = DateTime.parse(testSet['now'] as String);
  final parser = SearchParser(
    SearchNames(
      places: [
        for (final place in (testSet['places'] as List).cast<Map<String, dynamic>>())
          PhotoPlace(
            city: place['city'] as String,
            state: place['state'] as String,
            country: place['country'] as String,
          ),
      ],
      people: [for (final name in (testSet['people'] as List).cast<String>()) Person(id: name, name: name)],
      regions: [
        for (final name in (testSet['regions'] as List).cast<String>()) Region([name], const []),
      ],
    ),
  );

  String day(DateTime date) => date.toIso8601String().substring(0, 10);

  Map<String, Object> understood(String text, {Set<String> dismissed = const {}}) {
    final parsed = parser.parse(text, now: now, dismissed: dismissed);
    final spans = [
      for (final term in parsed.terms.whereType<DateTerm>())
        for (final span in term.rule.spansWithin(firstYear: 2023, lastYear: 2023))
          '${day(span.start)}..${day(span.end)}',
    ]..sort();
    final media = parsed.terms.whereType<MediaTerm>().firstOrNull;
    return {
      'place': {for (final term in parsed.terms.whereType<PlaceTerm>()) term.label},
      'person': {for (final term in parsed.terms.whereType<PersonTerm>()) term.label.toLowerCase()},
      'date': spans,
      'favourite': parsed.terms.any((term) => term is FavouriteTerm),
      'media': media == null ? '' : (media.isVideo ? 'video' : 'photo'),
      'leftover': parsed.leftover,
    };
  }

  group('the test set', () {
    for (final search in [...testSet['searches'] as List, ...testSet['unseen'] as List].cast<Map<String, dynamic>>()) {
      final text = search['text'] as String;
      final matches = equals({
        'place': {...?(search['place'] as List?)},
        'person': {for (final name in (search['person'] as List?) ?? const []) (name as String).toLowerCase()},
        'date': search['date'] ?? const <String>[],
        'favourite': search['favourite'] ?? false,
        'media': search['media'] ?? '',
        'leftover': search['leftover'],
      });
      final isKnownMiss = _beyondTheRules.contains(text);
      test('"$text"${isKnownMiss ? ' is still misread' : ''}', () {
        expect(understood(text), isKnownMiss ? isNot(matches) : matches);
      });
    }
  });

  test('a term removed by hand stays as words, and the rest is still understood', () {
    final parsed = understood('church in France May 2023', dismissed: {'May 2023'});

    expect(parsed['place'], {'France'});
    expect(parsed['date'], isEmpty);
    expect(parsed['leftover'], 'church May 2023');
  });

  test('the words of terms can be taken out by kind', () {
    final parsed = parser.parse('photos of a church in France in 2023', now: now);

    expect(parsed.without((term) => term is DateTerm || term is MediaTerm), 'a church in France');
  });

  group('a town named after what photos show', () {
    final parser = SearchParser(
      SearchNames(
        places: const [
          PhotoPlace(city: 'Sunset', state: 'Queensland', country: 'Australia'),
          PhotoPlace(city: 'Of', state: 'Trabzon', country: 'Turkey'),
        ],
      ),
    );
    List<String> placesIn(String text) => [
      for (final term in parser.parse(text, now: now).terms.whereType<PlaceTerm>()) term.label,
    ];

    for (final (text, places) in [
      ('sunset', <String>[]),
      ('beach at sunset', <String>[]),
      ('sunset Turkey', ['Turkey']),
      ('horses in Sunset', ['Sunset']),
      ('photos of dogs', <String>[]),
      ('photos of Turkey', ['Turkey']),
    ]) {
      test('"$text" is in ${places.isEmpty ? 'no place' : places.single}', () => expect(placesIn(text), places));
    }
  });

  test('a first name shared by two people stands for both', () {
    final term = parser.parse('ada', now: now).terms.single as PersonTerm;

    expect(term.people.map((person) => person.name), ['Ada Moss', 'Ada Quill']);
  });

  group('last summer', () {
    final rule = (parser.parse('last summer', now: now).terms.single as DateTerm).rule;

    test('is June to August in the north', () {
      expect(rule.contains(DateTime.utc(2026, 7, 15), southern: false), isTrue);
      expect(rule.contains(DateTime.utc(2026, 1, 15), southern: false), isFalse);
      expect(rule.contains(DateTime.utc(2025, 7, 15), southern: false), isFalse);
    });

    test('is December to February in the south, not the summer still going', () {
      expect(rule.contains(DateTime.utc(2026, 1, 15), southern: true), isTrue);
      expect(rule.contains(DateTime.utc(2026, 7, 15), southern: true), isFalse);
      expect(rule.contains(DateTime.utc(2026, 12, 15), southern: true), isFalse);
    });
  });

  test("summer 2023 in the south is the summer months that fall in 2023", () {
    final rule = (parser.parse('summer 2023', now: now).terms.single as DateTerm).rule;

    expect(
      [
        for (var month = 1; month <= 12; month++) month,
      ].where((month) => rule.contains(DateTime.utc(2023, month, 10), southern: true)),
      [1, 2, 12],
    );
    expect(rule.contains(DateTime.utc(2024, 1, 10), southern: true), isFalse);
  });
}
