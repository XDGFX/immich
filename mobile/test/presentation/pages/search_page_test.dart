import 'package:auto_route/auto_route.dart';
import 'package:drift/drift.dart' show DatabaseConnection;
import 'package:drift/native.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/data/db/main/dao/search_library.dart';
import 'package:immich_mobile/data/db/main/database.dart';
import 'package:immich_mobile/domain/models/config/app_config.dart';
import 'package:immich_mobile/domain/models/exact_filter.model.dart';
import 'package:immich_mobile/domain/models/photo_library.model.dart';
import 'package:immich_mobile/domain/models/search_term.model.dart';
import 'package:immich_mobile/domain/services/exact_filter.service.dart';
import 'package:immich_mobile/domain/services/timeline.service.dart';
import 'package:immich_mobile/domain/utils/asset_groups.dart';
import 'package:immich_mobile/generated/translations.g.dart';
import 'package:immich_mobile/infrastructure/repositories/timeline.repository.dart';
import 'package:immich_mobile/models/search/search_filter.model.dart';
import 'package:immich_mobile/presentation/pages/search/paginated_search.provider.dart';
import 'package:immich_mobile/presentation/pages/search/search.page.dart';
import 'package:immich_mobile/presentation/widgets/search/search_filter_suggestions.widget.dart';
import 'package:immich_mobile/presentation/widgets/surface/floating_surface.widget.dart';
import 'package:immich_mobile/presentation/widgets/timeline/timeline.widget.dart';
import 'package:immich_mobile/providers/infrastructure/search.provider.dart';
import 'package:immich_mobile/providers/infrastructure/settings.provider.dart';
import 'package:immich_mobile/providers/infrastructure/timeline.provider.dart';
import 'package:immich_mobile/providers/server_info.provider.dart';
import 'package:immich_mobile/routing/app_navigation_observer.dart';
import 'package:immich_mobile/widgets/search/search_filter/search_filter_chip.dart';
import 'package:mocktail/mocktail.dart';

import '../../infrastructure/repository.mock.dart';
import '../../unit/factories/remote_asset_factory.dart';
import '../../unit/presentation/presentation_context.dart';

/// Server info whose features arrive after the page is built, like on a slow or late connection
class DelayedServerInfoNotifier extends ServerInfoNotifier {
  DelayedServerInfoNotifier(super.serverInfoService);

  void enableSmartSearch() => state = state.copyWith(serverFeatures: state.serverFeatures.copyWith(smartSearch: true));
}

/// Finds the same photos whatever is searched for.
class _FixedSearch extends PaginatedSearchNotifier {
  static final _groups = AssetGroups.ungrouped([
    for (var i = 0; i < 200; i++) RemoteAssetFactory.create(id: 'photo-$i'),
  ]);

  _FixedSearch() : super((_) => throw UnimplementedError(), MockRemoteAssetRepository());

  @override
  Future<void> search(SearchFilter filter) async => state = SearchState(
    groups: _groups,
    terms: const [FavouriteTerm(words: 'favourite', label: 'favourite')],
    hasMore: false,
  );
}

class _NothingFound extends PaginatedSearchNotifier {
  final List<SearchFilter> searched;

  _NothingFound(this.searched) : super((_) => throw UnimplementedError(), MockRemoteAssetRepository());

  @override
  Future<void> search(SearchFilter filter) async {
    searched.add(filter);
    state = const SearchState(hasMore: false);
  }
}

class _MockLibrary extends Mock implements SearchLibraryDao {}

ExactFilterService _noPhotos() {
  final library = _MockLibrary();
  when(library.getPeople).thenAnswer((_) async => const []);
  when(library.getLibrary).thenAnswer((_) async => PhotoLibrary(const []));
  return ExactFilterService(library, () async => const []);
}

void main() {
  late PresentationContext context;

  setUp(() async => context = await PresentationContext.create());

  tearDown(() async => context.dispose());

  final searchField = find.byKey(const Key('search_text_field'));
  final contextSearchIcon = find.descendant(of: searchField, matching: find.byIcon(Icons.image_search_rounded));
  final filenameSearchIcon = find.descendant(of: searchField, matching: find.byIcon(Icons.abc_rounded));

  Future<DelayedServerInfoNotifier> pumpSearchPage(WidgetTester tester) async {
    final serverInfo = DelayedServerInfoNotifier(context.service.serverInfo);
    await tester.pumpTestWidget(
      context,
      const SearchPage(),
      overrides: [
        serverInfoProvider.overrideWith((ref) => serverInfo),
        exactFilterServiceProvider.overrideWithValue(_noPhotos()),
      ],
    );
    return serverInfo;
  }

  testWidgets('uses context search once smart search is reported by the server', (tester) async {
    final serverInfo = await pumpSearchPage(tester);
    expect(filenameSearchIcon, findsOneWidget);

    serverInfo.enableSmartSearch();
    await tester.pumpAndSettle();

    expect(contextSearchIcon, findsOneWidget);
    expect(filenameSearchIcon, findsNothing);
  });

  testWidgets('keeps the search type selected by the user', (tester) async {
    final serverInfo = await pumpSearchPage(tester);

    await tester.tap(find.byIcon(Icons.more_vert_rounded));
    await tester.pumpAndSettle();
    await tester.tap(find.byIcon(Icons.text_snippet_outlined));
    await tester.pumpAndSettle();

    serverInfo.enableSmartSearch();
    await tester.pumpAndSettle();

    expect(find.byIcon(Icons.text_snippet_outlined), findsOneWidget);
    expect(contextSearchIcon, findsNothing);
  });

  testWidgets('text sits in the middle of the search box', (tester) async {
    await pumpSearchPage(tester);
    await tester.enterText(searchField, 'beach');
    await tester.pump();

    final box = tester.getRect(find.ancestor(of: searchField, matching: find.byType(FloatingSurface)));
    expect(tester.getRect(find.byType(EditableText)).center.dy, moreOrLessEquals(box.center.dy, epsilon: 1));
  });

  group('suggestions', () {
    late List<SearchFilter> searched;

    Future<void> pumpWithSuggestions(WidgetTester tester) async {
      searched = [];
      final serverInfo = DelayedServerInfoNotifier(context.service.serverInfo);
      await tester.pumpTestWidget(
        context,
        const SearchPage(),
        overrides: [
          serverInfoProvider.overrideWith((ref) => serverInfo),
          exactFilterServiceProvider.overrideWithValue(_noPhotos()),
          paginatedSearchProvider.overrideWith((ref) => _NothingFound(searched)),
        ],
      );
      serverInfo.enableSmartSearch();
      await tester.pumpAndSettle();
    }

    testWidgets('a tapped filter takes its word out of the text and leaves the rest', (tester) async {
      await pumpWithSuggestions(tester);
      await tester.enterText(searchField, 'black dog unhear');
      await tester.pumpAndSettle();
      expect(find.text(StaticTranslations.instance.search_for_text(text: 'black dog unhear')), findsOneWidget);

      await tester.tap(find.widgetWithText(ListTile, StaticTranslations.instance.search_filter_not_hearted));
      await tester.pumpAndSettle();

      expect(searched.single.context, 'black dog');
      expect(searched.single.exactFilters, {const HeartedFilter(isHearted: false)});
      expect(find.widgetWithText(InputChip, StaticTranslations.instance.search_filter_not_hearted), findsOneWidget);
      expect(find.byType(SearchFilterSuggestions), findsNothing);
    });

    testWidgets('the ordinary search takes the text as typed', (tester) async {
      await pumpWithSuggestions(tester);
      await tester.enterText(searchField, 'night');
      await tester.pumpAndSettle();
      expect(find.widgetWithText(ListTile, StaticTranslations.instance.search_filter_night_sight), findsOneWidget);

      await tester.tap(find.text(StaticTranslations.instance.search_for_text(text: 'night')));
      await tester.pumpAndSettle();

      expect(searched.single.context, 'night');
      expect(searched.single.exactFilters, isEmpty);
    });

    testWidgets('a screen reader finds the suggestions, not the page they cover', (tester) async {
      await pumpWithSuggestions(tester);
      final covered = find.semantics.byLabel(StaticTranslations.instance.recently_added);
      expect(covered, findsOne);

      await tester.enterText(searchField, 'night');
      await tester.pumpAndSettle();

      expect(covered, findsNothing);
      expect(find.semantics.byLabel(StaticTranslations.instance.search_for_text(text: 'night')), findsOne);
    });

    testWidgets('removing the last filter and the text returns to the empty page', (tester) async {
      await pumpWithSuggestions(tester);
      final emptyPage = find.widgetWithText(ActionChip, StaticTranslations.instance.search_filter_night_sight);
      await tester.tap(emptyPage);
      await tester.pumpAndSettle();
      await tester.enterText(searchField, 'dog');
      await tester.testTextInput.receiveAction(TextInputAction.done);
      await tester.pumpAndSettle();
      expect(emptyPage, findsNothing);

      await tester.tap(
        find.descendant(
          of: find.widgetWithText(InputChip, StaticTranslations.instance.search_filter_night_sight),
          matching: find.byIcon(Icons.close_rounded),
        ),
      );
      await tester.pumpAndSettle();
      expect(emptyPage, findsNothing);
      await tester.enterText(searchField, '');
      await tester.pumpAndSettle();

      expect(emptyPage, findsOneWidget);
    });
  });

  testWidgets('the filters scroll away with the results and come back on the way up', (tester) async {
    final db = Drift(DatabaseConnection(NativeDatabase.memory(), closeStreamsSynchronously: true));
    addTearDown(db.close);
    final serverInfo = DelayedServerInfoNotifier(context.service.serverInfo);
    final router = RootStackRouter.build(
      routes: [AutoRoute(initial: true, page: PageInfo('Search', builder: (_) => const SearchPage()))],
    );
    addTearDown(router.dispose);
    await tester.pumpTestWidget(
      context,
      Router.withConfig(config: router.config(navigatorObservers: () => [TransitioningRouteObserver()])),
      overrides: [
        serverInfoProvider.overrideWith((ref) => serverInfo),
        paginatedSearchProvider.overrideWith((ref) => _FixedSearch()),
        appConfigProvider.overrideWithValue(const AppConfig()),
        timelineFactoryProvider.overrideWithValue(
          TimelineFactory(timelineRepository: TimelineRepository(db), settingsRepository: MockSettingsRepository()),
        ),
      ],
    );
    await tester.enterText(searchField, 'favourite');
    await tester.testTextInput.receiveAction(TextInputAction.done);
    await tester.pumpAndSettle();
    final filters = find.byType(SearchFilterChip).hitTestable();
    final terms = find.byType(InputChip).hitTestable();
    expect(filters, findsWidgets);
    expect(terms, findsOneWidget);

    await tester.drag(find.byType(Timeline), const Offset(0, -600));
    await tester.pumpAndSettle();
    expect(filters, findsNothing);
    expect(terms, findsNothing);
    expect(searchField.hitTestable(), findsOneWidget);
    expect(tester.getRect(find.byType(Timeline)).top, 0, reason: 'photos show behind the search box');

    await tester.drag(find.byType(Timeline), const Offset(0, 150));
    await tester.pumpAndSettle();
    expect(filters, findsWidgets);
    expect(terms, findsOneWidget);
  });
}
