import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart' show AssetType, AssetVisibility;
import 'package:immich_mobile/domain/models/search_term.model.dart';
import 'package:immich_mobile/domain/services/search.service.dart';
import 'package:immich_mobile/domain/services/search_session.dart';
import 'package:immich_mobile/infrastructure/repositories/search_api.repository.dart';
import 'package:immich_mobile/models/search/search_filter.model.dart';
import 'package:immich_mobile/presentation/pages/search/paginated_search.provider.dart';
import 'package:mocktail/mocktail.dart';
import 'package:openapi/api.dart' as api;

import '../../infrastructure/repository.mock.dart';

class _MockSearchApi extends Mock implements api.SearchApi {}

class _MockSystemConfigApi extends Mock implements api.SystemConfigApi {}

class _MockConfig extends Mock implements api.AdminConfigDto {}

class _MockMachineLearning extends Mock implements api.AdminConfigMachineLearningDto {}

class _MockClip extends Mock implements api.AdminConfigClipDto {}

const _near = SearchService.cutoffDistance - 0.05;
const _far = SearchService.cutoffDistance + 0.05;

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

typedef _Photo = ({String id, double distance});

void main() {
  late _MockSearchApi searchApi;
  late _MockSystemConfigApi configApi;
  late MockRemoteAssetRepository repository;
  late PaginatedSearchNotifier sut;

  setUpAll(() {
    registerFallbackValue(api.SmartSearchDto());
    registerFallbackValue(AssetVisibility.timeline);
  });

  void serveModel(String modelName) {
    final config = _MockConfig();
    final machineLearning = _MockMachineLearning();
    final clip = _MockClip();
    when(() => config.machineLearning).thenReturn(machineLearning);
    when(() => machineLearning.clip).thenReturn(clip);
    when(() => clip.modelName).thenReturn(modelName);
    when(() => configApi.getConfig()).thenAnswer((_) async => config);
  }

  setUp(() {
    searchApi = _MockSearchApi();
    configApi = _MockSystemConfigApi();
    repository = MockRemoteAssetRepository();
    when(() => repository.watchDeletedAssetIds(any(), any())).thenAnswer((_) => Stream.value(const {}));
    when(() => repository.getStackIds(any())).thenAnswer((_) async => const {});
    serveModel(SearchService.cutoffModel);
    final service = SearchService(SearchApiRepository(searchApi, configApi));
    sut = PaginatedSearchNotifier(
      (filter) async =>
          (session: ServerSession(service, filter), terms: const <SearchTerm>[], unmatched: const <SearchTerm>{}),
      repository,
    );
    addTearDown(sut.dispose);
  });

  String cursorAt(double distance) =>
      base64Url.encode(utf8.encode(jsonEncode({'distance': distance}))).replaceAll('=', '');

  double distanceOf(String cursor) =>
      (jsonDecode(utf8.decode(base64Url.decode(base64Url.normalize(cursor)))) as Map)['distance'] as double;

  api.AssetResponseDto dto(_Photo photo) {
    final time = DateTime.utc(2026);
    return api.AssetResponseDto(
      checksum: photo.id,
      createdAt: time,
      duration: null,
      fileCreatedAt: time,
      fileModifiedAt: time,
      hasMetadata: true,
      height: 1,
      id: photo.id,
      isArchived: false,
      isEdited: false,
      isFavorite: false,
      isOffline: false,
      isTrashed: false,
      localDateTime: time,
      originalFileName: '${photo.id}.jpg',
      originalPath: '/${photo.id}.jpg',
      ownerId: 'owner',
      thumbhash: null,
      type: api.AssetTypeEnum.IMAGE,
      updatedAt: time,
      visibility: api.AssetVisibility.timeline,
      width: 1,
    );
  }

  /// Answers as the server does: the closest photos strictly past the cursor, [pageSize] at most.
  void servePhotos(List<_Photo> photos, {int pageSize = 100, bool Function(String cursor)? refuses}) {
    when(() => searchApi.searchSmart(any())).thenAnswer((call) async {
      final request = call.positionalArguments.single as api.SmartSearchDto;
      final cursor = request.cursor.isPresent ? request.cursor.value : null;
      if (cursor != null && (refuses?.call(cursor) ?? false)) {
        throw api.ApiException(400, 'Invalid cursor');
      }
      final past = [
        for (final photo in photos)
          if (cursor == null || photo.distance > distanceOf(cursor)) photo,
      ];
      final page = past.take(pageSize < request.size.value! ? pageSize : request.size.value!).toList();
      return api.SearchResponseDto(
        assets: api.SearchAssetResponseDto(
          count: page.length,
          items: page.map(dto).toList(),
          nextCursor: page.length < past.length ? cursorAt(page.last.distance) : null,
          nextPage: null,
        ),
      );
    });
  }

  /// A photo for each distance, named by its place in the list.
  List<_Photo> photosAt(List<double> distances) => [
    for (final (i, distance) in distances.indexed) (id: 'p$i', distance: distance),
  ];

  Future<void> search([SearchFilter filter = _beach]) async {
    await sut.search(filter);
    await pumpEventQueue();
  }

  List<(SearchHeading, int)> sections() => [
    for (final section in sut.state.sections) (section.heading, section.tileCount),
  ];

  test('photos closer than the cut-off are best matches, and the rest are less relevant', () async {
    servePhotos(photosAt([_near, _near + 0.01, _near + 0.02, _far, _far + 0.01]));

    await search();

    expect(sections(), [(SearchHeading.bestMatches, 3), (SearchHeading.lessRelevant, 2)]);
  });

  test('with nothing closer than the cut-off there are no strong matches, and the rest still shows', () async {
    servePhotos(photosAt([_far, _far + 0.01]));

    await search();

    expect(sections(), [(SearchHeading.noStrongMatches, 2)]);
  });

  test('best matches run on over pages until one goes past the cut-off', () async {
    const step = 0.0001;
    servePhotos(photosAt([for (var i = 0; i < 250; i++) (i < 130 ? _near : _far) + i * step]));

    await search();
    expect(sections(), [(SearchHeading.bestMatches, 100)]);

    await search();
    expect(sections(), [(SearchHeading.bestMatches, 130), (SearchHeading.lessRelevant, 70)]);

    await search();
    expect(sections(), [(SearchHeading.bestMatches, 130), (SearchHeading.lessRelevant, 120)]);
    expect(sut.state.hasMore, isFalse);
    expect({for (final asset in sut.state.groups.all) asset.id}, hasLength(250));
  });

  test('a stack with a best match in it is a best match', () async {
    servePhotos(photosAt([_near, _far, _far + 0.01]));
    when(() => repository.getStackIds(any())).thenAnswer((_) async => const {'p0': 'stack', 'p1': 'stack'});

    await search();

    expect(sections(), [(SearchHeading.bestMatches, 1), (SearchHeading.lessRelevant, 1)]);
  });

  test('results are in one undivided list when the server refuses the cut-off', () async {
    servePhotos(photosAt([_near, _far]), refuses: (cursor) => distanceOf(cursor) == SearchService.cutoffDistance);

    await search();

    expect(sut.state.groups.covers, hasLength(2));
    expect(sections(), isEmpty);
  });

  test('results are in one undivided list on a model the cut-off was not tuned for', () async {
    serveModel('ViT-B-32__openai');
    servePhotos(photosAt([_near, _far]));

    await search();

    expect(sut.state.groups.covers, hasLength(2));
    expect(sections(), isEmpty);
  });

  test('results are in one undivided list when the user may not see which model the server runs', () async {
    when(() => configApi.getConfig()).thenThrow(api.ApiException(403, 'Forbidden'));
    servePhotos(photosAt([_near, _far]));

    await search();

    expect(sut.state.groups.covers, hasLength(2));
    expect(sections(), isEmpty);
  });

  test('photos like another photo are not divided, as the cut-off was tuned on text', () async {
    servePhotos(photosAt([_near, _far]));

    await search(_beach.copyWith(context: null, assetId: 'photo'));

    expect(sections(), isEmpty);
  });

  test('a new search starts without the last one\'s divider', () async {
    servePhotos(photosAt([_near, _far]));
    await search();

    sut.clear();
    expect(sections(), isEmpty);

    servePhotos(photosAt([_far]));
    await search();
    expect(sections(), [(SearchHeading.noStrongMatches, 1)]);
  });
}
