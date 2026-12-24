import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/presentation/widgets/navigation/floating_tab_bar.widget.dart';
import 'package:immich_mobile/presentation/widgets/navigation/tab_emphasis.widget.dart';
import 'package:immich_mobile/presentation/widgets/surface/surface_style.dart';

const _destinations = [
  NavigationDestination(label: 'First', icon: Icon(Icons.looks_one)),
  NavigationDestination(label: 'Second', icon: Icon(Icons.looks_two)),
  NavigationDestination(label: 'Third', icon: Icon(Icons.looks_3)),
  NavigationDestination(label: 'Off', icon: Icon(Icons.block), enabled: false),
  NavigationDestination(label: 'Last', icon: Icon(Icons.search)),
];

extension on WidgetTester {
  // The bar's surface reads the personal settings.
  Future<void> pumpApp(Widget app) => pumpWidget(ProviderScope(child: app));
}

void main() {
  group('bottomOverlayInset', () {
    const system = EdgeInsets.only(bottom: 24);

    test('is zero when the bottom padding is the system inset alone', () {
      expect(bottomOverlayInset(const MediaQueryData(padding: system, viewPadding: system)), 0);
    });

    test('is zero while the keyboard covers the system inset', () {
      expect(bottomOverlayInset(const MediaQueryData(viewPadding: system)), 0);
    });

    test('is the padding a scaffold adds for a bar its body runs behind', () {
      expect(bottomOverlayInset(const MediaQueryData(padding: EdgeInsets.only(bottom: 96))), 96);
    });
  });

  group('FloatingTabBar', () {
    testWidgets('reports the index of the destination tapped, labelled or as the icon at the end', (tester) async {
      final selected = <int>[];
      await tester.pumpApp(
        MaterialApp(
          home: Scaffold(
            bottomNavigationBar: FloatingTabBar(
              destinations: _destinations,
              selectedIndex: 0,
              onDestinationSelected: selected.add,
            ),
          ),
        ),
      );

      await tester.tap(find.text('Third'));
      await tester.tap(find.byIcon(Icons.search));
      await tester.tap(find.text('First'));
      await tester.tap(find.text('Off'));

      expect(selected, [2, 4, 0]);
      expect(find.text('Last'), findsNothing);
    });

    testWidgets('lets the page run behind it, take touches beside it, and know how much it covers', (tester) async {
      var pageTaps = 0;
      late double pageBottomPadding;
      await tester.pumpApp(
        MaterialApp(
          home: Scaffold(
            extendBody: true,
            body: Builder(
              builder: (context) {
                pageBottomPadding = MediaQuery.paddingOf(context).bottom;
                return GestureDetector(
                  behavior: HitTestBehavior.opaque,
                  onTap: () => pageTaps++,
                  child: const SizedBox.expand(),
                );
              },
            ),
            bottomNavigationBar: FloatingTabBar(
              destinations: _destinations,
              selectedIndex: 0,
              onDestinationSelected: (_) {},
            ),
          ),
        ),
      );

      final bar = tester.getRect(find.byType(FloatingTabBar));
      expect(bar.height, greaterThan(0));
      expect(pageBottomPadding, bar.height);

      await tester.tapAt(Offset(bar.left + 4, tester.getCenter(find.text('First')).dy));
      expect(pageTaps, 1);
    });

    testWidgets('stays where it is but pads no page while the keyboard covers it', (tester) async {
      addTearDown(tester.view.reset);
      // As the tab shell and the Library page are: only the page's own scaffold resizes for the keyboard.
      await tester.pumpApp(
        MaterialApp(
          home: Scaffold(
            resizeToAvoidBottomInset: false,
            extendBody: true,
            body: const Scaffold(body: CustomScrollView(slivers: [SliverBottomPadding()])),
            bottomNavigationBar: FloatingTabBar(
              destinations: _destinations,
              selectedIndex: 0,
              onDestinationSelected: (_) {},
            ),
          ),
        ),
      );
      // A sliver of no extent counts as offstage.
      final padding = find.byType(SliverPadding, skipOffstage: false);
      double pagePadding() => tester.renderObject<RenderSliver>(padding).geometry!.scrollExtent;
      final pill = tester.getRect(find.text('First'));
      expect(pagePadding(), greaterThan(0));

      tester.view.viewInsets = const FakeViewPadding(bottom: 900);
      await tester.pump();

      expect(pagePadding(), 0);
      expect(tester.getRect(find.text('First')), pill);
    });

    testWidgets('rises by the larger of the system bar and the system gesture area', (tester) async {
      Future<double> barHeight({required double systemBar, required double gestureArea}) async {
        await tester.pumpApp(
          MaterialApp(
            home: MediaQuery(
              data: MediaQueryData(
                padding: EdgeInsets.only(bottom: systemBar),
                viewPadding: EdgeInsets.only(bottom: systemBar),
                systemGestureInsets: EdgeInsets.only(bottom: gestureArea),
              ),
              child: Scaffold(
                bottomNavigationBar: FloatingTabBar(
                  destinations: _destinations,
                  selectedIndex: 0,
                  onDestinationSelected: (_) {},
                ),
              ),
            ),
          ),
        );
        return tester.getSize(find.byType(FloatingTabBar)).height;
      }

      final bare = await barHeight(systemBar: 0, gestureArea: 0);

      expect(await barHeight(systemBar: 24, gestureArea: 32) - bare, 32);
      expect(await barHeight(systemBar: 48, gestureArea: 0) - bare, 48);
    });
  });

  group('the mark on the selected destination', () {
    Future<void> pumpBar(WidgetTester tester, {required int selectedIndex}) => tester.pumpApp(
      MaterialApp(
        home: Scaffold(
          bottomNavigationBar: FloatingTabBar(
            destinations: _destinations,
            selectedIndex: selectedIndex,
            onDestinationSelected: (_) {},
          ),
        ),
      ),
    );

    final emphasis = find.byType(TabEmphasis);
    // The whole of the destination that holds [content], which is what the mark covers
    Rect destination(WidgetTester tester, Finder content) =>
        tester.getRect(find.ancestor(of: content, matching: find.byType(InkWell)));

    testWidgets('glides from one destination to the next one selected', (tester) async {
      await pumpBar(tester, selectedIndex: 0);
      final first = destination(tester, find.text('First'));
      final third = destination(tester, find.text('Third'));
      expect(_markOf(tester, emphasis), rectMoreOrLessEquals(first, epsilon: 0.01));

      await pumpBar(tester, selectedIndex: 2);
      await tester.pump(kEmphasisGlideDuration ~/ 2);
      final gliding = _markOf(tester, emphasis)!;
      expect(gliding.left, inExclusiveRange(first.left, third.left));
      expect(gliding.right, inExclusiveRange(first.right, third.right));

      await tester.pumpAndSettle();
      expect(_markOf(tester, emphasis), rectMoreOrLessEquals(third, epsilon: 0.01));
    });

    testWidgets('is a circle on the icon at the end', (tester) async {
      await pumpBar(tester, selectedIndex: 4);
      final mark = _markOf(tester, emphasis)!;

      expect(mark, rectMoreOrLessEquals(destination(tester, find.byIcon(Icons.search)), epsilon: 0.01));
      expect(mark.width, moreOrLessEquals(mark.height, epsilon: 0.01));
    });
  });
}

/// Where on the screen the emphasis paints its mark, or null when it paints none
Rect? _markOf(WidgetTester tester, Finder emphasis) {
  RRect? mark;
  final notingTheMark = paints
    ..something((method, arguments) {
      if (method != #drawRRect) {
        return false;
      }
      mark ??= arguments.first as RRect;
      return true;
    });
  // Passes with or without a mark: this only looks at what is painted
  expect(emphasis, anyOf(notingTheMark, anything));

  return mark?.outerRect.shift(tester.getTopLeft(emphasis));
}
