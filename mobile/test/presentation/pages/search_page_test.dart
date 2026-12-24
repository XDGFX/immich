import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/models/search/search_filter.model.dart';
import 'package:immich_mobile/platform/speech_api.g.dart';
import 'package:immich_mobile/presentation/pages/search/paginated_search.provider.dart';
import 'package:immich_mobile/presentation/pages/search/search.page.dart';
import 'package:immich_mobile/providers/infrastructure/speech.provider.dart';
import 'package:immich_mobile/providers/server_info.provider.dart';
import 'package:mocktail/mocktail.dart';

import '../../infrastructure/repository.mock.dart';
import '../../unit/presentation/presentation_context.dart';

/// Server info whose features arrive after the page is built, like on a slow or late connection
class DelayedServerInfoNotifier extends ServerInfoNotifier {
  DelayedServerInfoNotifier(super.serverInfoService);

  void enableSmartSearch() => state = state.copyWith(serverFeatures: state.serverFeatures.copyWith(smartSearch: true));
}

class _MockSpeechApi extends Mock implements SpeechApi {}

/// Keeps what was searched for, and finds nothing.
class _RecordingSearch extends PaginatedSearchNotifier {
  final List<SearchFilter> searched;

  _RecordingSearch(this.searched) : super((_) => throw UnimplementedError(), MockRemoteAssetRepository());

  @override
  Future<void> search(SearchFilter filter) async => searched.add(filter);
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
      overrides: [serverInfoProvider.overrideWith((ref) => serverInfo)],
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

  testWidgets('what is said is searched for as if it were typed', (tester) async {
    final speech = _MockSpeechApi();
    when(speech.listen).thenAnswer((_) async => 'beach in France');
    final searched = <SearchFilter>[];
    final serverInfo = DelayedServerInfoNotifier(context.service.serverInfo);
    await tester.pumpTestWidget(
      context,
      const SearchPage(),
      overrides: [
        speechApiProvider.overrideWithValue(speech),
        canListenProvider.overrideWith((_) => true),
        serverInfoProvider.overrideWith((ref) => serverInfo),
        paginatedSearchProvider.overrideWith((ref) => _RecordingSearch(searched)),
      ],
    );

    serverInfo.enableSmartSearch();
    await tester.pumpAndSettle();

    await tester.tap(find.byIcon(Icons.mic_none_rounded));
    await tester.pumpAndSettle();

    expect(searched.single.context, 'beach in France');
    expect(find.text('beach in France'), findsOneWidget);
  });
}
