import 'dart:convert';
import 'dart:io';

import 'package:collection/collection.dart';
import 'package:flutter/material.dart' show DateTimeRange;
import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/data/db/main/dao/search_library.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/exact_filter.model.dart';
import 'package:immich_mobile/domain/models/person.model.dart';
import 'package:immich_mobile/domain/models/photo_library.model.dart';
import 'package:immich_mobile/domain/models/search_narrowing.model.dart';
import 'package:immich_mobile/domain/models/search_result.model.dart';
import 'package:immich_mobile/domain/models/search_term.model.dart';
import 'package:immich_mobile/domain/services/exact_filter.service.dart';
import 'package:immich_mobile/domain/services/search.service.dart';
import 'package:immich_mobile/domain/services/typed_search.service.dart';
import 'package:immich_mobile/infrastructure/repositories/search_api.repository.dart';
import 'package:immich_mobile/models/search/search_filter.model.dart';
import 'package:immich_mobile/presentation/pages/search/paginated_search.provider.dart';
import 'package:mocktail/mocktail.dart';
import 'package:openapi/api.dart' as api;

import '../../infrastructure/repository.mock.dart';
import '../../unit/factories/remote_asset_factory.dart';

class _MockSearchApi extends Mock implements api.SearchApi {}

class _MockSystemConfigApi extends Mock implements api.SystemConfigApi {}

class _MockConfig extends Mock implements api.AdminConfigDto {}

class _MockMachineLearning extends Mock implements api.AdminConfigMachineLearningDto {}

class _MockClip extends Mock implements api.AdminConfigClipDto {}

class _MockSearchService extends Mock implements SearchService {}

class _MockLibrary extends Mock implements SearchLibraryDao {}

const _empty = SearchFilter(
  people: {},
  location: SearchLocationFilter(),
  camera: SearchCameraFilter(),
  date: SearchDateFilter(),
  display: SearchDisplayFilters(isNotInAlbum: false, isArchive: false, isFavorite: false),
  rating: SearchRatingFilter(),
  mediaType: AssetType.other,
);

typedef _Json = Map<String, dynamic>;

/// A made-up photo, as both the server and the phone know it.
class _Photo {
  final _Json _json;
  final _Json? place;

  _Photo(this._json, Map<String, _Json> places) : place = places[_json['place']];

  String get id => _json['id'] as String;
  DateTime get local => DateTime.parse('${_json['taken']}Z');
  DateTime get utc => _json['utc'] == null ? local : DateTime.parse('${_json['utc']}Z');
  bool get isVideo => _json['video'] == true;
  bool get isFavourite => _json['favourite'] == true;
  List<String> get people => ((_json['people'] as List?) ?? const []).cast();

  double distanceTo(String text) => ((_json['shows'] as _Json)[text] as num?)?.toDouble() ?? 1;

  LibraryPhoto get inLibrary => LibraryPhoto(
    id: id,
    ownerId: 'owner',
    createdAt: utc,
    localTime: local,
    type: isVideo ? AssetType.video : AssetType.image,
    isFavorite: isFavourite,
    make: _json['camera'] == true ? 'Camera' : null,
    place: switch (place) {
      final place? => PhotoPlace(
        city: place['city'] as String,
        state: place['state'] as String,
        country: place['country'] as String,
        latitude: place['country'] == 'Australia' ? -33 : 45,
        longitude: 0,
      ),
      null => null,
    },
  );

  RemoteAsset get asset => RemoteAsset(
    id: id,
    name: id,
    ownerId: 'owner',
    checksum: id,
    type: AssetType.image,
    createdAt: utc,
    updatedAt: utc,
    isEdited: false,
  );

  api.AssetResponseDto get dto => api.AssetResponseDto(
    checksum: id,
    createdAt: utc,
    duration: null,
    fileCreatedAt: utc,
    fileModifiedAt: utc,
    hasMetadata: true,
    height: 1,
    id: id,
    isArchived: false,
    isEdited: false,
    isFavorite: isFavourite,
    isOffline: false,
    isTrashed: false,
    localDateTime: local,
    originalFileName: id,
    originalPath: id,
    ownerId: 'owner',
    thumbhash: null,
    type: isVideo ? api.AssetTypeEnum.VIDEO : api.AssetTypeEnum.IMAGE,
    updatedAt: utc,
    visibility: api.AssetVisibility.timeline,
    width: 1,
  );
}

/// Whether [photo] passes [filter] as the server reads it, or throws on a condition this doesn't know.
bool _passes(_Photo photo, _Json filter) => filter.entries.every((entry) {
  final condition = entry.value;
  bool named(String field) {
    final value = photo.place?[field];
    final wanted = condition as _Json;
    return wanted.containsKey('in') ? (wanted['in'] as List).contains(value) : wanted['eq'] == value;
  }

  switch (entry.key) {
    case 'trashedAt' || 'visibility':
      return true;
    case 'country' || 'state' || 'city':
      return named(entry.key);
    case 'type':
      return (condition as _Json)['eq'] == (photo.isVideo ? 'VIDEO' : 'IMAGE');
    case 'isFavorite':
      return (condition as _Json)['eq'] == photo.isFavourite;
    case 'personIds':
      final wanted = condition as _Json;
      return wanted.containsKey('any')
          ? (wanted['any'] as List).any(photo.people.contains)
          : (wanted['all'] as List).every(photo.people.contains);
    case 'takenAt':
      final range = condition as _Json;
      return !photo.utc.isBefore(DateTime.parse(range['gte'] as String)) &&
          !photo.utc.isAfter(DateTime.parse(range['lte'] as String));
    case 'id':
      return (condition as _Json)['eq'] == photo.id;
    case 'or':
      return (condition as List).any((branch) => _passes(photo, branch as _Json));
    default:
      throw UnsupportedError(entry.key);
  }
});

void main() {
  final testSet = jsonDecode(File('test/fixtures/typed_searches.json').readAsStringSync()) as _Json;
  final places = {for (final place in (testSet['places'] as List).cast<_Json>()) place['city'] as String: place};
  final photos = [for (final photo in (testSet['photos'] as List).cast<_Json>()) _Photo(photo, places)];
  late _MockSearchApi searchApi;
  late _MockSystemConfigApi configApi;
  late _MockLibrary library;
  late List<_Json> requests;
  late int serverPageSize;
  late PaginatedSearchNotifier sut;

  setUpAll(() {
    registerFallbackValue(api.SmartSearchDto());
    registerFallbackValue(AssetVisibility.timeline);
    registerFallbackValue(_empty);
  });

  String cursorAt(double distance) => base64Url.encode(utf8.encode(jsonEncode({'distance': distance})));

  double distanceOf(String cursor) =>
      (jsonDecode(utf8.decode(base64Url.decode(base64Url.normalize(cursor)))) as Map)['distance'] as double;

  api.SearchResponseDto answer(_Json request) {
    final cursor = request['cursor'] as String?;
    final text = request['query'] as String;
    // A tiny step by place in the list, as no two real photos are at the same distance.
    final distances = {for (final (i, photo) in photos.indexed) photo: photo.distanceTo(text) + i * 1e-6};
    final past = photos
        .where((photo) => _passes(photo, request['filter'] as _Json))
        .where((photo) => cursor == null || distances[photo]! > distanceOf(cursor))
        .sortedBy<num>((photo) => distances[photo]!);
    final size = request['size'] as int;
    final page = past.take(size < serverPageSize ? size : serverPageSize).toList();
    return api.SearchResponseDto(
      assets: api.SearchAssetResponseDto(
        count: page.length,
        items: [for (final photo in page) photo.dto],
        nextCursor: page.length < past.length ? cursorAt(distances[page.last]!) : null,
        nextPage: null,
      ),
    );
  }

  setUp(() {
    searchApi = _MockSearchApi();
    configApi = _MockSystemConfigApi();
    library = _MockLibrary();
    requests = [];
    serverPageSize = 1000;
    when(() => searchApi.searchSmart(any())).thenAnswer((call) async {
      final request = jsonDecode(jsonEncode(call.positionalArguments.single)) as _Json;
      requests.add(request);
      return answer(request);
    });

    final config = _MockConfig();
    final machineLearning = _MockMachineLearning();
    final clip = _MockClip();
    when(() => config.machineLearning).thenReturn(machineLearning);
    when(() => machineLearning.clip).thenReturn(clip);
    when(() => clip.modelName).thenReturn(SearchService.cutoffModel);
    when(() => configApi.getConfig()).thenAnswer((_) async => config);

    when(() => library.getLibrary()).thenAnswer((_) async => PhotoLibrary(photos.map((photo) => photo.inLibrary)));
    when(
      () => library.getPlaces(),
    ).thenAnswer((_) async => PhotoLibrary(photos.map((p) => p.inLibrary)).places.toList());
    when(() => library.getPeople()).thenAnswer(
      (_) async => [for (final name in (testSet['people'] as List).cast<String>()) Person(id: name, name: name)],
    );
    when(() => library.getPhotoIdsOf(any())).thenAnswer((call) async {
      final ids = (call.positionalArguments.single as Iterable<String>).toSet();
      return {
        for (final photo in photos)
          if (photo.people.any(ids.contains)) photo.id,
      };
    });
    when(() => library.getAssets(any())).thenAnswer(
      (call) async => [
        for (final id in call.positionalArguments.single as List<String>)
          photos.firstWhere((photo) => photo.id == id).asset,
      ],
    );

    final remoteAssets = MockRemoteAssetRepository();
    when(() => remoteAssets.watchDeletedAssetIds(any(), any())).thenAnswer((_) => Stream.value(const {}));
    when(() => remoteAssets.getStackIds(any())).thenAnswer((_) async => const {});
    final service = TypedSearchService(
      SearchService(SearchApiRepository(searchApi, configApi)),
      library,
      () async => const [],
      ExactFilterService(library, () async => const []),
      now: () => DateTime.parse(testSet['now'] as String),
    );
    sut = PaginatedSearchNotifier(service.start, remoteAssets);
    addTearDown(sut.dispose);
  });

  Future<void> search(SearchFilter filter) async {
    for (var i = 0; i < 20 && sut.state.hasMore; i++) {
      await sut.search(filter);
      await pumpEventQueue();
    }
  }

  List<String> shown() => [for (final asset in sut.state.groups.covers) asset.id];

  int bestCount() => sut.state.sections.firstWhereOrNull((s) => s.heading == SearchHeading.bestMatches)?.tileCount ?? 0;

  void expectRanked(_Json expected) {
    final best = (expected['best'] as List).cast<String>();
    final next = (expected['next'] as List).cast<String>();
    expect(shown().take(bestCount()), best);
    expect(shown().skip(best.length).take(next.length), next);
    expect(shown().toSet(), hasLength(shown().length), reason: 'no photo shows twice');
    if (best.isEmpty) {
      expect(sut.state.sections.single.heading, SearchHeading.noStrongMatches);
    }
  }

  group('the test set, in order', () {
    for (final ranked in (testSet['ranked'] as List).cast<_Json>()) {
      final text = ranked['text'] as String;
      for (final pageSize in [1000, 2]) {
        test('"$text" in pages of $pageSize', () async {
          serverPageSize = pageSize;

          await search(_empty.copyWith(context: text));

          expectRanked(ranked);
        });
      }
    }
  });

  test('a place hides nothing', () async {
    await search(_empty.copyWith(context: 'church in France'));

    expect(shown().toSet(), {for (final photo in photos) photo.id});
  });

  test('photos that say nothing of where they are are put in order by one request for just those', () async {
    await search(_empty.copyWith(context: 'church in France'));

    final ordering = requests.where((request) => request['query'] == 'church in France').single;
    final asked = [
      for (final branch in (ordering['filter'] as _Json)['or'] as List)
        ((branch as _Json)['id'] as _Json)['eq'] as String,
    ];
    expect(asked, isNotEmpty);
    expect(asked, everyElement(isIn([for (final photo in photos.where((p) => p.place == null)) photo.id])));
    expect(ordering['size'], asked.length);
  });

  test('a search with nothing to understand goes to the server as typed', () async {
    await sut.search(_empty.copyWith(context: 'black dog, sleeping'));

    expect(requests.first, {
      'query': 'black dog, sleeping',
      'size': SearchApiRepository.smartPageSize,
      'filter': {
        'trashedAt': {'eq': null},
        'visibility': {'eq': 'timeline'},
      },
    });
    expect(sut.state.terms, isEmpty);
    verifyNever(() => library.getLibrary());
  });

  test('a search goes to the server as typed when the phone fails to look anything up', () async {
    when(() => library.getPlaces()).thenAnswer((_) async => throw StateError('no database'));

    await search(_empty.copyWith(context: 'church in France'));

    expect(requests.first['query'], 'church in France');
    expect(shown(), isNotEmpty);
  });

  test('without a cut-off a place goes back to being words, and a date still filters', () async {
    when(() => configApi.getConfig()).thenThrow(api.ApiException(403, 'Forbidden'));

    await search(_empty.copyWith(context: 'church in France 2024'));

    expect(requests.last['query'], 'church in France');
    expect(shown().toSet(), {'dog', 'clip', 'midnight-2024'});
    expect(sut.state.terms.single, isA<DateTerm>());
    expect(sut.state.sections, isEmpty);
  });

  test('a place is still ranked when the first request fails and the next works', () async {
    when(() => searchApi.searchSmart(any())).thenThrow(api.ApiException(503, 'Unavailable'));
    await sut.search(_empty.copyWith(context: 'church in France'));
    expect(shown(), isEmpty);

    when(
      () => searchApi.searchSmart(any()),
    ).thenAnswer((call) async => answer(jsonDecode(jsonEncode(call.positionalArguments.single)) as _Json));
    await search(_empty.copyWith(context: 'church in France'));

    expect(shown().take(bestCount()), ['fr-church-near', 'fr-church-far', 'probable-church']);
    expect(sut.state.terms.single, isA<PlaceTerm>());
  });

  test('a term removed by hand is searched for as words', () async {
    await search(_empty.copyWith(context: 'church in France', dismissedTerms: {'France'}));

    expect(requests.first['query'], 'church in France');
    expect(sut.state.terms, isEmpty);
  });

  test('a place set by hand beats a typed one', () async {
    await search(
      _empty.copyWith(
        context: 'church in France',
        location: const SearchLocationFilter(country: 'Australia'),
      ),
    );

    expect(sut.state.terms, isEmpty);
    expect(requests.first['query'], 'church');
    expect(shown().take(bestCount()), ['au-church']);
  });

  test('a date set by hand beats a typed one', () async {
    await search(
      _empty.copyWith(
        context: 'church 2024',
        date: SearchDateFilter(takenAfter: DateTime(2023, 7), takenBefore: DateTime(2023, 7, 31, 23, 59, 59)),
      ),
    );

    expect(shown(), ['au-church', 'guessed-au-church', 'au-beach']);
  });

  test('a filter that leaves nothing shows the plain search instead', () async {
    await search(_empty.copyWith(context: 'church in 2010'));

    expect(sut.state.sections.single.heading, SearchHeading.noStrongMatches);
    expect(shown(), hasLength(photos.length));
  });

  group('a term that no photo matches is reported', () {
    List<String> unmatched() => [for (final term in sut.state.unmatchedTerms) term.words];

    test('when it is a date', () async {
      await search(_empty.copyWith(context: 'beach 1995'));

      expect([for (final term in sut.state.terms) term.words], ['1995']);
      expect(unmatched(), ['1995']);
      expect(shown(), hasLength(photos.length));
    });

    test('and the other terms still apply', () async {
      await search(_empty.copyWith(context: 'videos 1995'));

      expect(unmatched(), ['1995']);
      expect(shown(), ['clip']);
    });

    test('when it is a place with no photo from the date', () async {
      await search(_empty.copyWith(context: 'France 2024'));

      expect(unmatched(), ['France']);
      expect(shown().toSet(), {'dog', 'clip', 'midnight-2024'});
    });

    test('when it is a person with no photo from the date', () async {
      await search(_empty.copyWith(context: 'Rose 2024'));

      expect(unmatched(), ['Rose']);
      expect(shown().toSet(), {'dog', 'clip', 'midnight-2024'});
    });

    test('with every filter, when they only have photos apart', () async {
      await search(_empty.copyWith(context: 'videos 2023'));

      expect(unmatched(), ['videos', '2023']);
      expect(shown(), hasLength(photos.length));
    });

    test('but not when a photo was probably taken there', () async {
      await search(
        _empty.copyWith(
          context: 'France',
          date: SearchDateFilter(takenAfter: DateTime(2023, 5, 4), takenBefore: DateTime(2023, 5, 4, 23, 59, 59)),
        ),
      );

      expect(unmatched(), isEmpty);
    });

    test('and none is when each has photos', () async {
      await search(_empty.copyWith(context: 'church in France 2023'));

      expect(sut.state.terms, hasLength(2));
      expect(unmatched(), isEmpty);
    });
  });

  group('with filters tapped', () {
    final australia = PlaceFilter.country('Australia');
    const hearted = HeartedFilter(isHearted: true);
    const notHearted = HeartedFilter(isHearted: false);
    const videos = PhotoTypeFilter(PhotoType.video);

    test('filters alone list their photos newest first, without the server', () async {
      when(() => searchApi.searchSmart(any())).thenThrow(const SocketException('offline'));

      await search(_empty.copyWith(exactFilters: {australia, notHearted}));

      expect(shown(), ['clip', 'dog', 'midnight-2024', 'au-church', 'midnight-2023']);
      expect(sut.state.sections, isEmpty);
      expect(requests, isEmpty);
    });

    test('words keep to them, best first', () async {
      await search(_empty.copyWith(context: 'church', exactFilters: {australia}));

      expect(shown().first, 'au-church');
      expect(shown().toSet(), {'au-church', 'au-beach', 'dog', 'clip', 'midnight-2023', 'midnight-2024'});
    });

    test('typed terms rank and filter within them', () async {
      await search(_empty.copyWith(context: 'church in France', exactFilters: {australia}));

      expect(shown().toSet(), {'au-church', 'au-beach', 'dog', 'clip', 'midnight-2023', 'midnight-2024'});

      sut.clear();
      await search(_empty.copyWith(context: 'videos', exactFilters: {australia}));

      expect(shown(), ['clip']);
    });

    test('a term they rule out leaves the rest of the search within them', () async {
      await search(_empty.copyWith(context: 'beach 1995', exactFilters: {videos}));

      expect(shown(), ['clip']);
    });

    test('filters set by hand apply too', () async {
      await search(
        _empty.copyWith(
          date: SearchDateFilter(takenAfter: DateTime(2024), takenBefore: DateTime(2024, 1, 31)),
          exactFilters: {australia},
        ),
      );

      expect(shown(), ['midnight-2024']);
    });

    test('nothing is asked of the server when no photo passes', () async {
      await search(_empty.copyWith(context: 'church', exactFilters: {videos, hearted}));

      expect(shown(), isEmpty);
      expect(sut.state.hasMore, isFalse);
      expect(requests, isEmpty);
    });

    test('whole pages from the server with none of them do not end the search', () async {
      // Too many pass to ask for them by id, and all rank below 300 that don't.
      final ranked = [
        for (var i = 0; i < 1500; i++) RemoteAssetFactory.create(id: 'ranked-$i').copyWith(isFavorite: i >= 300),
      ];
      when(() => library.getLibrary()).thenAnswer(
        (_) async => PhotoLibrary([
          for (final asset in ranked)
            LibraryPhoto(
              id: asset.id,
              ownerId: 'owner',
              createdAt: asset.createdAt,
              localTime: asset.createdAt,
              isFavorite: asset.isFavorite,
            ),
        ]),
      );
      final server = _MockSearchService();
      when(() => server.findCutoff(any(), narrowing: any(named: 'narrowing'))).thenAnswer((_) async => null);
      when(
        () => server.search(
          any(),
          any(),
          narrowing: any(named: 'narrowing'),
          size: any(named: 'size'),
        ),
      ).thenAnswer((call) async {
        final narrowing = call.namedArguments[#narrowing] as SearchNarrowing;
        expect(narrowing.photoIds, isEmpty);
        final start = int.parse(call.positionalArguments[1] as String? ?? '0');
        final end = start + (call.namedArguments[#size] as int);
        final page = ranked.skip(start).take(end - start).toList();
        return SearchResult(
          assets: page,
          nextPage: end < ranked.length ? '$end' : null,
          unwanted: {
            for (final asset in page)
              if (!narrowing.isWanted!(asset.id, asset.createdAt)) asset.id,
          },
        );
      });
      final typed = TypedSearchService(
        server,
        library,
        () async => const [],
        ExactFilterService(library, () async => const []),
      );
      final remoteAssets = MockRemoteAssetRepository();
      when(() => remoteAssets.watchDeletedAssetIds(any(), any())).thenAnswer((_) => Stream.value(const {}));
      when(() => remoteAssets.getStackIds(any())).thenAnswer((_) async => const {});
      sut = PaginatedSearchNotifier(typed.start, remoteAssets);

      final filter = _empty.copyWith(context: 'dog', exactFilters: {hearted});
      await sut.search(filter);
      await pumpEventQueue();

      expect(shown().first, 'ranked-300');
      expect(shown().length, greaterThanOrEqualTo(SearchApiRepository.smartPageSize));

      await search(filter);

      expect(shown(), [for (var i = 300; i < 1500; i++) 'ranked-$i']);
    });

    test('nothing shows when the library cannot be read', () async {
      when(() => library.getLibrary()).thenAnswer((_) async => throw StateError('no database'));

      await search(_empty.copyWith(context: 'church', exactFilters: {australia}));

      expect(shown(), isEmpty);
    });
  });

  test('a date alone lists its photos newest first, with no headings', () async {
    await search(_empty.copyWith(context: 'July 2023'));

    expect(shown(), ['au-beach', 'guessed-au-church', 'au-church']);
    expect(sut.state.sections, isEmpty);
    expect(requests, isEmpty);
  });

  test('summer goes by the hemisphere a photo was taken in', () async {
    await search(_empty.copyWith(context: 'summer'));

    // July in Sydney is winter, and February is summer.
    expect(shown(), ['dog', 'midnight-2024', 'midnight-2023']);
  });

  test('the date picker goes by the clock where a photo was taken', () async {
    final picked = DateTimeRange(start: DateTime(2023), end: DateTime(2023, 1, 31));

    await search(
      _empty.copyWith(
        context: 'fireworks',
        date: SearchDateFilter(
          takenAfter: picked.start,
          takenBefore: picked.end.add(const Duration(hours: 23, minutes: 59, seconds: 59)),
        ),
      ),
    );

    expect(shown(), ['midnight-2023']);
  });
}
