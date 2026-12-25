import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/data/server/locked_search.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/locked_search.model.dart';
import 'package:immich_mobile/presentation/pages/locked_search.page.dart';
import 'package:immich_mobile/providers/locked_folders.provider.dart';
import 'package:immich_mobile/providers/locked_search.provider.dart';
import 'package:mocktail/mocktail.dart';

import '../factories/remote_asset_factory.dart';
import 'presentation_context.dart';

class _FakeApi extends Fake implements LockedSearchApiRepository {
  final asked = <(LockedSearch, String?)>[];
  final answers = <Completer<LockedSearchResults>>[];

  @override
  Future<LockedSearchResults> search(LockedSearch search, {String? cursor}) {
    asked.add((search, cursor));
    answers.add(Completer());
    return answers.last.future;
  }
}

void main() {
  late PresentationContext context;
  late _FakeApi api;
  late StreamController<Set<String>> gone;
  final search = lockedSearchProvider('page');

  setUp(() async {
    context = await PresentationContext.create();
    api = _FakeApi();
    gone = StreamController.broadcast();
    registerFallbackValue(AssetVisibility.locked);
    when(
      () => context.repository.remoteAsset.repo.watchDeletedAssetIds(any(), AssetVisibility.locked),
    ).thenAnswer((_) => gone.stream);
  });
  tearDown(() async {
    await gone.close();
    await context.dispose();
  });

  ProviderContainer container() {
    final container = ProviderContainer(
      overrides: [...context.overrides, lockedSearchApiRepositoryProvider.overrideWithValue(api)],
    );
    addTearDown(container.dispose);
    return container;
  }

  test('an answer to an earlier search is dropped', () async {
    final it = container();
    it.listen(search, (_, _) {});
    final notifier = it.read(search.notifier);
    final (old, latest) = (RemoteAssetFactory.create(), RemoteAssetFactory.create());

    unawaited(notifier.search(const LockedNameSearch('a')));
    unawaited(notifier.search(const LockedNameSearch('b')));
    api.answers[1].complete((assets: [latest], next: null));
    api.answers[0].complete((assets: [old], next: null));
    await pumpEventQueue();

    expect(it.read(search).assets, [latest]);
  });

  test('more results follow the cursor, and stop after the last page', () async {
    final it = container();
    it.listen(search, (_, _) {});
    final notifier = it.read(search.notifier);
    final assets = [RemoteAssetFactory.create(), RemoteAssetFactory.create()];

    unawaited(notifier.search(const LockedNameSearch('a')));
    api.answers[0].complete((assets: [assets[0]], next: 'page 2'));
    await pumpEventQueue();
    unawaited(notifier.loadMore());
    api.answers[1].complete((assets: [assets[1]], next: null));
    await pumpEventQueue();
    await notifier.loadMore();

    expect(api.asked.map((call) => call.$2), [null, 'page 2']);
    expect(it.read(search).assets, assets);
  });

  test('a result leaves the list once it is deleted or unlocked', () async {
    final it = container();
    it.listen(search, (_, _) {});
    final (kept, removed) = (RemoteAssetFactory.create(), RemoteAssetFactory.create());

    unawaited(it.read(search.notifier).search(const LockedNameSearch('a')));
    api.answers.single.complete((assets: [removed, kept], next: null));
    await pumpEventQueue();
    gone.add({removed.id});
    await pumpEventQueue();

    expect(it.read(search).assets, [kept]);
  });

  test('nothing of a search is kept once nothing shows it', () async {
    final it = container();
    final shown = it.listen(search, (_, _) {});
    unawaited(it.read(search.notifier).search(const LockedNameSearch('a')));
    api.answers.single.complete((assets: [RemoteAssetFactory.create()], next: null));
    await pumpEventQueue();

    shown.close();
    await pumpEventQueue();

    expect(it.read(search), (assets: const <RemoteAsset>[], status: LockedSearchStatus.idle));
  });

  Future<void> pumpPage(WidgetTester tester, LockedSearchPage page) async {
    await tester.pumpTestWidget(
      context,
      page,
      overrides: [
        lockedFolderPathsProvider.overrideWith((_) => const ['/files/clips/long', '/files/clips/short', '/files/trip']),
        lockedSearchProvider.overrideWith((_, _) => LockedSearchNotifier(api, context.repository.remoteAsset.repo)),
      ],
      expectSettle: false,
    );
    await tester.pump();
  }

  final nameSwitch = find.descendant(of: find.byType(SegmentedButton<bool>), matching: find.byType(Text)).last;

  testWidgets('the keyboard is told not to learn or suggest what is typed', (tester) async {
    await pumpPage(tester, const LockedSearchPage());

    final field = tester.widget<TextField>(find.byType(TextField));
    expect((field.enableIMEPersonalizedLearning, field.enableSuggestions, field.autocorrect), (false, false, false));
  });

  testWidgets('opened for a photo, it searches for those like it', (tester) async {
    await pumpPage(tester, const LockedSearchPage(similarTo: 'photo'));

    expect(api.asked.single.$1, isA<LockedSimilarSearch>().having((search) => search.assetId, 'assetId', 'photo'));
  });

  testWidgets('switching to names searches again for the same text', (tester) async {
    await pumpPage(tester, const LockedSearchPage());

    await tester.enterText(find.byType(TextField), 'trip');
    await tester.testTextInput.receiveAction(TextInputAction.search);
    await tester.tap(nameSwitch);
    await tester.pump();

    expect(api.asked.map((call) => call.$1), [
      isA<LockedContentSearch>().having((search) => search.text, 'text', 'trip'),
      isA<LockedNameSearch>().having((search) => search.text, 'text', 'trip'),
    ]);
  });

  List<String> offeredFolders(WidgetTester tester) => [
    for (final tile in tester.widgetList<ListTile>(find.byType(ListTile))) (tile.title! as Text).data!,
  ];

  testWidgets('folders are there to pick before anything is typed', (tester) async {
    await pumpPage(tester, const LockedSearchPage());
    await tester.pump();
    expect(offeredFolders(tester), ['clips', 'trip']);

    await tester.enterText(find.byType(TextField), 'long');
    await tester.pump();
    expect(offeredFolders(tester), isEmpty);
  });

  testWidgets('searching by name, typing narrows the folders at any depth', (tester) async {
    await pumpPage(tester, const LockedSearchPage());
    await tester.tap(nameSwitch);
    await tester.pump();

    await tester.enterText(find.byType(TextField), 'LONG');
    await tester.pump();
    expect(offeredFolders(tester), ['long']);
    expect(api.asked, isEmpty);
  });

  testWidgets('photos like another come without folders', (tester) async {
    await pumpPage(tester, const LockedSearchPage(similarTo: 'photo'));
    api.answers.single.complete((assets: const <RemoteAsset>[], next: null));
    await tester.pumpAndSettle();

    expect(offeredFolders(tester), isEmpty);
  });
}
