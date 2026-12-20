import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/presentation/widgets/surface/floating_surface.widget.dart';
import 'package:immich_mobile/presentation/widgets/surface/surface_grain.widget.dart';
import 'package:immich_mobile/presentation/widgets/surface/surface_style.dart';
import 'package:immich_mobile/providers/infrastructure/personal_settings.provider.dart';

void main() {
  testWidgets('the tile of noise is made once, however many surfaces and frames draw it', (tester) async {
    Widget surfaces(double size) => MaterialApp(
      home: Column(
        children: [
          FloatingSurface(child: SizedBox.square(dimension: size)),
          FloatingSurface(circular: true, child: SizedBox.square(dimension: size)),
        ],
      ),
    );

    await tester.pumpApp(surfaces(40));
    await tester.pumpApp(surfaces(60));
    await tester.pumpApp(const SizedBox());
    await tester.pumpApp(surfaces(40));

    expect(debugGrainTilesMade, 1);
  });

  testWidgets('the grain is not painted again while the page scrolls beneath its surface', (tester) async {
    await tester.pumpApp(
      const MaterialApp(
        home: CustomScrollView(
          slivers: [
            SliverAppBar(pinned: true, flexibleSpace: FloatingSurface(child: SizedBox.expand())),
            SliverToBoxAdapter(child: SizedBox(height: 3000)),
          ],
        ),
      ),
    );
    final grain = tester.renderObject<RenderRepaintBoundary>(
      find.descendant(of: find.byType(SurfaceGrain), matching: find.byType(RepaintBoundary)),
    );
    grain.debugResetMetrics();

    await tester.drag(find.byType(CustomScrollView), const Offset(0, -300));
    await tester.pump();

    expect(grain.debugAsymmetricPaintCount, greaterThan(0), reason: 'the surface around the grain was painted');
    expect(grain.debugSymmetricPaintCount, 0, reason: 'the grain was not');
  });

  testWidgets('a surface blurs what is behind it before laying its fill over the blur', (tester) async {
    await tester.pumpApp(const MaterialApp(home: FloatingSurface(child: SizedBox.square(dimension: 40))));

    final fill = find.byWidgetPredicate(
      (widget) => widget is Material && widget.color?.a == kFloatingSurfaceOpacity,
    );
    expect(find.ancestor(of: fill, matching: find.byType(BackdropFilter)), findsOneWidget);
    expect(find.descendant(of: fill, matching: find.byType(BackdropFilter)), findsNothing);
  });

  testWidgets('with the grain switched off, a surface draws none', (tester) async {
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          personalSettingsProvider.overrideWithValue(.off([.surfaceGrain])),
        ],
        child: const MaterialApp(home: FloatingSurface(child: SizedBox.square(dimension: 40))),
      ),
    );

    expect(find.byType(SurfaceGrain), findsOneWidget);
    expect(find.descendant(of: find.byType(SurfaceGrain), matching: find.byType(CustomPaint)), findsNothing);
  });
}

extension on WidgetTester {
  // The grain reads the personal settings.
  Future<void> pumpApp(Widget app) => pumpWidget(ProviderScope(child: app));
}
