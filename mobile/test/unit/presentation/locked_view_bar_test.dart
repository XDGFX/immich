import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/locked_view.model.dart';
import 'package:immich_mobile/presentation/widgets/locked_folder/locked_view_bar.widget.dart';
import 'package:immich_mobile/presentation/widgets/timeline/fixed/segment_builder.dart';
import 'package:immich_mobile/presentation/widgets/timeline/timeline.state.dart';
import 'package:immich_mobile/providers/locked_view.provider.dart';

import '../factories/remote_asset_factory.dart';
import 'presentation_context.dart';

void main() {
  late PresentationContext context;

  setUp(() async => context = await PresentationContext.create());
  tearDown(() => context.dispose());

  Future<LockedView Function()> pumpBar(WidgetTester tester, {List<Override> overrides = const []}) async {
    await tester.pumpTestWidget(
      context,
      const CustomScrollView(slivers: [LockedViewBar()]),
      overrides: [timelineSegmentProvider.overrideWith((_) => Stream.value(const [])), ...overrides],
    );
    final container = ProviderScope.containerOf(tester.element(find.byType(LockedViewBar)));
    return () => container.read(lockedViewProvider);
  }

  testWidgets('sorting by length offers no date groups, and a date sort brings them back', (tester) async {
    final view = await pumpBar(tester);

    await tester.tap(find.byType(ActionChip).first);
    await tester.pumpAndSettle();
    await tester.tap(find.byType(MenuItemButton).at(LockedSort.longest.index));
    await tester.pumpAndSettle();
    expect((view().sort, view().group), (LockedSort.longest, LockedGroup.none));

    await tester.tap(find.byType(ActionChip).last);
    await tester.pumpAndSettle();
    expect(find.byType(MenuItemButton), findsNWidgets(LockedGroup.values.length - 1));
    await tester.tapAt(Offset.zero);
    await tester.pumpAndSettle();

    await tester.tap(find.byType(ActionChip).first);
    await tester.pumpAndSettle();
    await tester.tap(find.byType(MenuItemButton).at(LockedSort.newest.index));
    await tester.pumpAndSettle();
    expect((view().sort, view().group), (LockedSort.newest, LockedGroup.date));
  });

  testWidgets('a chip adds its kind to those shown, and takes it away again', (tester) async {
    final view = await pumpBar(tester);
    final chip = find.byType(FilterChip).first;

    await tester.tap(chip);
    await tester.pumpAndSettle();
    expect(view().kinds, {LockedKind.photo});

    await tester.tap(chip);
    await tester.pumpAndSettle();
    expect(view().kinds, isEmpty);
  });

  testWidgets('the view cannot change while files are selected', (tester) async {
    final view = await pumpBar(tester, overrides: context.selected({RemoteAssetFactory.create()}));

    await tester.tap(find.byType(FilterChip).first, warnIfMissed: false);
    await tester.pumpAndSettle();

    expect(view(), const LockedView());
  });

  test('shuffling again gives another order', () {
    final first = const LockedView().sortedBy(LockedSort.shuffle);

    expect(first.sortedBy(LockedSort.shuffle), isNot(first));
  });

  test('a type group has room for its header in an undated list', () {
    final segments = const FixedSegmentBuilder(
      buckets: [LockedKindBucket(kind: LockedKind.gif, assetCount: 3)],
      tileHeight: 100,
      columnCount: 3,
      groupBy: .none,
    ).generate();

    expect(segments.single.headerExtent, greaterThan(0));
  });
}
