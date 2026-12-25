import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/domain/models/search_term.model.dart';
import 'package:immich_mobile/presentation/widgets/search/search_term_chips.widget.dart';

import '../../../unit/presentation/presentation_context.dart';

void main() {
  late PresentationContext context;

  setUp(() async => context = await PresentationContext.create());

  tearDown(() async => context.dispose());

  testWidgets('each term has a chip, and removing one says which', (tester) async {
    final france = PlaceTerm(words: 'france', label: 'France', contains: (_) => true);
    const videos = MediaTerm(words: 'videos', label: 'videos', isVideo: true);
    final removed = <SearchTerm>[];
    await tester.pumpTestWidget(
      context,
      Scaffold(
        body: SearchTermChips(terms: [france, videos], onRemoved: removed.add),
      ),
    );
    expect(find.text('France'), findsOneWidget);

    await tester.tap(
      find.descendant(of: find.widgetWithText(InputChip, 'Videos'), matching: find.byIcon(Icons.close_rounded)),
    );

    expect(removed, [videos]);
  });

  testWidgets('a term that no photo matches is crossed out and says so', (tester) async {
    const videos = MediaTerm(words: 'videos', label: 'videos', isVideo: true);
    const hearted = FavouriteTerm(words: 'hearted', label: 'hearted');
    await tester.pumpTestWidget(
      context,
      Scaffold(
        body: SearchTermChips(terms: const [videos, hearted], unmatched: const {hearted}, onRemoved: (_) {}),
      ),
    );

    InputChip chipOf(String label) => tester.widget(find.widgetWithText(InputChip, label));
    expect(chipOf('Hearted').labelStyle?.decoration, TextDecoration.lineThrough);
    expect(chipOf('Videos').labelStyle?.decoration, isNot(TextDecoration.lineThrough));
    expect(find.byTooltip('No photos match'), findsOneWidget);
  });
}
