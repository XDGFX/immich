import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/presentation/widgets/surface/floating_surface.widget.dart';
import 'package:immich_mobile/presentation/widgets/surface/surface_grain.widget.dart';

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

    await tester.pumpWidget(surfaces(40));
    await tester.pumpWidget(surfaces(60));
    await tester.pumpWidget(const SizedBox());
    await tester.pumpWidget(surfaces(40));

    expect(debugGrainTilesMade, 1);
  });

  testWidgets('the grain is not painted again while the page scrolls beneath its surface', (tester) async {
    await tester.pumpWidget(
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
}
