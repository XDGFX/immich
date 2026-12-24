import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart' show AssetType;
import 'package:immich_mobile/domain/models/person.model.dart';
import 'package:immich_mobile/domain/models/search_narrowing.model.dart';
import 'package:immich_mobile/domain/models/tag.model.dart';
import 'package:immich_mobile/domain/utils/wall_dates.dart';
import 'package:immich_mobile/infrastructure/repositories/search_api.repository.dart';
import 'package:immich_mobile/models/search/search_filter.model.dart';
import 'package:immich_mobile/utils/option.dart';
import 'package:mocktail/mocktail.dart';
import 'package:openapi/api.dart' as api;

class _MockSearchApi extends Mock implements api.SearchApi {}

class _MockSystemConfigApi extends Mock implements api.SystemConfigApi {}

const _beach = SearchFilter(
  context: 'beach',
  people: {},
  location: SearchLocationFilter(),
  camera: SearchCameraFilter(),
  date: SearchDateFilter(),
  display: SearchDisplayFilters(isNotInAlbum: false, isArchive: false, isFavorite: false),
  rating: SearchRatingFilter(),
  mediaType: AssetType.other,
);

void main() {
  late _MockSearchApi searchApi;
  late SearchApiRepository sut;

  setUpAll(() => registerFallbackValue(api.SmartSearchDto()));

  setUp(() {
    searchApi = _MockSearchApi();
    sut = SearchApiRepository(searchApi, _MockSystemConfigApi());
    when(() => searchApi.searchSmart(any())).thenAnswer((_) async => null);
  });

  /// The last smart search request, as it goes to the server.
  Object? sent() => jsonDecode(jsonEncode(verify(() => searchApi.searchSmart(captureAny())).captured.last));

  test(
    'a plain search leaves out the trash, and sends none of the fields the server refuses beside a filter',
    () async {
      await sut.search(_beach, null);

      expect(sent(), {
        'query': 'beach',
        'size': 100,
        'filter': {
          'trashedAt': {'eq': null},
          'visibility': {'eq': 'timeline'},
        },
      });
    },
  );

  test('every filter reaches the server', () async {
    await sut.search(
      _beach.copyWith(
        people: {const Person(id: 'person', name: 'Ada')},
        tags: {const Tag(id: 'tag', value: 'boats')},
        location: const SearchLocationFilter(country: 'France', state: 'Brittany', city: 'Brest'),
        camera: const SearchCameraFilter(make: 'Acme', model: 'One'),
        date: SearchDateFilter(takenAfter: DateTime(2024), takenBefore: DateTime(2024, 12, 31, 23, 59, 59)),
        rating: const SearchRatingFilter(rating: Option.some(null)),
        display: const SearchDisplayFilters(isNotInAlbum: true, isArchive: true, isFavorite: true),
        mediaType: AssetType.video,
      ),
      'next',
    );

    expect(sent(), {
      'query': 'beach',
      'size': 100,
      'cursor': 'next',
      'filter': {
        'personIds': {
          'all': ['person'],
        },
        'tagIds': {
          'all': ['tag'],
        },
        'country': {'eq': 'France'},
        'state': {'eq': 'Brittany'},
        'city': {'eq': 'Brest'},
        'make': {'eq': 'Acme'},
        'model': {'eq': 'One'},
        'takenAt': {'gte': '2023-12-31T00:00:00.000Z', 'lte': '2025-01-02T00:00:00.000Z'},
        'rating': {'eq': null},
        'isFavorite': {'eq': true},
        'hasAlbums': {'eq': false},
        'type': {'eq': 'VIDEO'},
        'trashedAt': {'eq': null},
        'visibility': {'eq': 'archive'},
      },
    });
  });

  test('typed places, dates and people go as one list of ways to fit', () async {
    await sut.search(
      _beach,
      null,
      narrowing: SearchNarrowing(
        dates: [WallSpan.months(2023, 6), WallSpan.months(2024, 6)],
        place: (cities: {'Paris'}, countries: const {}),
        personIds: {'ada', 'rose'},
      ),
    );

    const june2023 = {'gte': '2023-05-31T00:00:00.000Z', 'lte': '2023-07-02T00:00:00.000Z'};
    const june2024 = {'gte': '2024-05-31T00:00:00.000Z', 'lte': '2024-07-02T00:00:00.000Z'};
    const paris = {
      'in': ['Paris'],
    };
    const nowhere = {'eq': null};
    expect((sent()! as Map)['filter'], {
      'trashedAt': {'eq': null},
      'visibility': {'eq': 'timeline'},
      'personIds': {
        'any': ['ada', 'rose'],
      },
      'or': [
        {'takenAt': june2023, 'city': paris},
        {'takenAt': june2023, 'country': nowhere},
        {'takenAt': june2024, 'city': paris},
        {'takenAt': june2024, 'country': nowhere},
      ],
    });
  });

  test('a town list too long to repeat for every date is left out, and the dates still go', () async {
    await sut.search(
      _beach,
      null,
      narrowing: SearchNarrowing(
        dates: [for (var year = 2000; year < 2025; year++) WallSpan.months(year, 6)],
        place: (cities: {for (var i = 0; i < 2000; i++) 'Town $i'}, countries: const {}),
      ),
    );

    final branches = ((sent()! as Map)['filter'] as Map)['or'] as List;
    expect(branches, hasLength(25));
    expect(branches.first, {'takenAt': isA<Map<String, dynamic>>()});
  });

  // From server/src/utils/search-cursor.ts at v4.0.0: base64url, unpadded, of {"distance":0.907}.
  const cursor = 'eyJkaXN0YW5jZSI6MC45MDd9';

  test('photos past a distance are asked for with a cursor the server can read', () async {
    await sut.searchSmartBeyond(_beach, 0.907, size: 20);

    expect(sent(), containsPair('cursor', cursor));
  });

  test('a cursor says how far the results have got, and one in another format says nothing', () {
    expect(SearchApiRepository.distanceOfCursor(cursor), 0.907);
    expect(SearchApiRepository.distanceOfCursor('opaque!'), isNull);
    expect(SearchApiRepository.distanceOfCursor(base64Url.encode(utf8.encode('[2]'))), isNull);
  });
}
