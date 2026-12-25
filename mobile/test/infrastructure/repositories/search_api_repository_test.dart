import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart' show AssetType;
import 'package:immich_mobile/domain/models/person.model.dart';
import 'package:immich_mobile/domain/models/tag.model.dart';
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
        date: SearchDateFilter(takenAfter: DateTime.utc(2024), takenBefore: DateTime.utc(2025)),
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
        'takenAt': {'gte': '2024-01-01T00:00:00.000Z', 'lte': '2025-01-01T00:00:00.000Z'},
        'rating': {'eq': null},
        'isFavorite': {'eq': true},
        'hasAlbums': {'eq': false},
        'type': {'eq': 'VIDEO'},
        'trashedAt': {'eq': null},
        'visibility': {'eq': 'archive'},
      },
    });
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
