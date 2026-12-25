import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/data/server/locked_search.dart';
import 'package:immich_mobile/domain/models/locked_search.model.dart';
import 'package:mocktail/mocktail.dart';
import 'package:openapi/api.dart';

class _MockSearchApi extends Mock implements SearchApi {}

void main() {
  late _MockSearchApi api;
  late LockedSearchApiRepository sut;

  final response = SearchResponseDto(
    assets: SearchAssetResponseDto(count: 0, items: const [], nextCursor: 'next', nextPage: null),
  );
  const onlyLocked = {
    'visibility': {'eq': 'locked'},
    'trashedAt': {'eq': null},
  };

  setUpAll(() {
    registerFallbackValue(SmartSearchDto());
    registerFallbackValue(MetadataSearchDto());
  });

  setUp(() {
    api = _MockSearchApi();
    sut = LockedSearchApiRepository(api);
    when(() => api.searchSmart(any())).thenAnswer((_) async => response);
    when(() => api.searchAssets(any())).thenAnswer((_) async => response);
  });

  Map<String, dynamic> json(Object dto) => jsonDecode(jsonEncode(dto)) as Map<String, dynamic>;

  // The server refuses a request that has a filter and any of the older fields, even an empty list
  test('a search by contents sends only the text, the locked folder and the page', () async {
    final page = await sut.search(const LockedContentSearch('a boat', language: 'en-AU'), cursor: 'here');

    final sent = verify(() => api.searchSmart(captureAny())).captured.single as SmartSearchDto;
    expect(json(sent), {
      'query': 'a boat',
      'language': 'en-AU',
      'filter': onlyLocked,
      'cursor': 'here',
      'size': LockedSearchApiRepository.pageSize,
    });
    expect(page.next, 'next');
  });

  test('a search by name looks in the file name and the path', () async {
    await sut.search(const LockedNameSearch('trip'));

    final sent = verify(() => api.searchAssets(captureAny())).captured.single as MetadataSearchDto;
    expect(json(sent)['filter'], {
      ...onlyLocked,
      'or': [
        {
          'originalFileName': {'like': 'trip'},
        },
        {
          'originalPath': {'like': 'trip'},
        },
      ],
    });
  });

  test('a search for similar files sends the asset and no text', () async {
    await sut.search(const LockedSimilarSearch('photo'));

    final sent = json(verify(() => api.searchSmart(captureAny())).captured.single as Object);
    expect((sent['queryAssetId'], sent.containsKey('query')), ('photo', false));
    expect(sent['filter'], onlyLocked);
  });
}
