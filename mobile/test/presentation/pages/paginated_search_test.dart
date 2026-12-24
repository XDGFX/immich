import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/search_result.model.dart';
import 'package:immich_mobile/domain/services/search.service.dart';
import 'package:immich_mobile/domain/utils/asset_groups.dart';
import 'package:immich_mobile/infrastructure/repositories/search_api.repository.dart';
import 'package:immich_mobile/models/search/search_filter.model.dart';
import 'package:immich_mobile/presentation/pages/search/paginated_search.provider.dart';
import 'package:mocktail/mocktail.dart';

import '../../infrastructure/repository.mock.dart';

class _MockSearchService extends Mock implements SearchService {}

const _smart = SearchFilter(
  context: 'beach',
  people: {},
  location: SearchLocationFilter(),
  camera: SearchCameraFilter(),
  date: SearchDateFilter(),
  display: SearchDisplayFilters(isNotInAlbum: false, isArchive: false, isFavorite: false),
  rating: SearchRatingFilter(),
  mediaType: AssetType.other,
);

final _filename = _smart.copyWith(context: null, filename: 'IMG');

void main() {
  late _MockSearchService service;
  late MockRemoteAssetRepository repository;
  late StreamController<Set<String>> deletedIds;
  late PaginatedSearchNotifier sut;

  setUpAll(() {
    registerFallbackValue(_smart);
    registerFallbackValue(AssetVisibility.timeline);
  });

  setUp(() {
    service = _MockSearchService();
    repository = MockRemoteAssetRepository();
    deletedIds = StreamController.broadcast();
    addTearDown(deletedIds.close);
    when(() => repository.watchDeletedAssetIds(any(), any())).thenAnswer((_) async* {
      yield const {};
      yield* deletedIds.stream;
    });
    when(() => repository.getStackIds(any())).thenAnswer((_) async => const {});
    when(() => service.findCutoff(any())).thenAnswer((_) async => null);
    sut = PaginatedSearchNotifier(service, repository);
    addTearDown(sut.dispose);
  });

  RemoteAsset photo(String id, {required int burst}) => RemoteAsset(
    id: id,
    name: '$id.jpg',
    ownerId: 'owner',
    checksum: id,
    type: AssetType.image,
    createdAt: DateTime.utc(2026).add(burstGap * (burst * 3)),
    updatedAt: DateTime.utc(2026),
    isEdited: false,
  );

  void servePages(List<List<RemoteAsset>> pages) {
    when(() => service.search(any(), any())).thenAnswer((call) async {
      final page = int.parse(call.positionalArguments[1] as String? ?? '1');
      return SearchResult(assets: pages[page - 1], nextPage: page < pages.length ? '${page + 1}' : null);
    });
  }

  Future<void> search(SearchFilter filter) async {
    await sut.search(filter);
    await pumpEventQueue();
  }

  List<String> ids(List<BaseAsset> assets) => assets.map((asset) => asset.id).toList();

  test('a burst split across two pages stays one tile, where its best photo ranked', () async {
    servePages([
      [photo('a1', burst: 1), photo('b1', burst: 2)],
      [photo('c1', burst: 3), photo('a2', burst: 1)],
    ]);

    await search(_smart);

    final groups = sut.state.groups;
    expect(ids(groups.covers), ['a1', 'b1', 'c1']);
    expect(ids(groups.all), ['a1', 'a2', 'b1', 'c1']);
    expect(sut.state.isLoading, isFalse);
  });

  test('stacks come from the phone, as the server leaves them out of search results', () async {
    servePages([
      [photo('raw', burst: 1), photo('export', burst: 2)],
    ]);
    when(() => repository.getStackIds(any())).thenAnswer((_) async => {'raw': 'stack', 'export': 'stack'});

    await search(_smart);

    expect(ids(sut.state.groups.covers), ['raw']);
  });

  test('a filename search shows every photo', () async {
    servePages([
      [photo('a1', burst: 1), photo('a2', burst: 1)],
      [photo('a3', burst: 1)],
    ]);

    await search(_filename);

    expect(ids(sut.state.groups.covers), ['a1', 'a2']);
    verify(() => service.search(any(), any())).called(1);
  });

  test('a load goes on through pages of the same burst until it has a page of tiles', () async {
    const pageSize = SearchApiRepository.smartPageSize;
    servePages([
      [for (var i = 0; i < pageSize; i++) photo('same$i', burst: 0)],
      [for (var i = 1; i <= pageSize; i++) photo('own$i', burst: i)],
      [photo('later', burst: pageSize + 1)],
    ]);

    await search(_smart);

    expect(sut.state.groups.covers, hasLength(pageSize + 1));
    expect(sut.state.hasMore, isTrue);
    expect(sut.state.isLoading, isFalse);
  });

  test('a page that fails ends the load and keeps what came before, to try again', () async {
    when(
      () => service.search(any(), null),
    ).thenAnswer((_) async => SearchResult(assets: [photo('a', burst: 1)], nextPage: '2'));
    when(() => service.search(any(), '2')).thenAnswer((_) async => null);

    await search(_smart);

    expect(ids(sut.state.groups.covers), ['a']);
    expect(sut.state.hasMore, isTrue);
    expect(sut.state.isLoading, isFalse);
  });

  test('a page still on its way when a new search starts is dropped', () async {
    final slow = Completer<SearchResult?>();
    when(() => service.search(_smart, null)).thenAnswer((_) => slow.future);
    when(() => service.search(_filename, null)).thenAnswer((_) async => SearchResult(assets: [photo('new', burst: 1)]));

    unawaited(sut.search(_smart));
    sut.clear();
    await search(_filename);
    slow.complete(SearchResult(assets: [photo('old', burst: 2)], nextPage: '2'));
    await pumpEventQueue();

    expect(ids(sut.state.groups.all), ['new']);
  });

  test('deleting the photo on a tile puts the next best in its place, and says the tiles changed', () async {
    servePages([
      [photo('a1', burst: 1), photo('b1', burst: 2), photo('a2', burst: 1)],
    ]);
    final shown = <List<String>>[];
    final subscription = sut.groups.listen((groups) => shown.add(ids(groups.covers)));
    addTearDown(subscription.cancel);

    await search(_smart);
    deletedIds.add({'a1'});
    await pumpEventQueue();

    expect(shown.last, ['a2', 'b1']);
    expect(shown.where((covers) => covers.isNotEmpty), hasLength(2));
  });
}
