import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/presentation/widgets/export_arrival/export_arrival.widget.dart';

void main() {
  Widget app({bool disableAnimations = false}) => MaterialApp(
    home: MediaQuery(
      data: MediaQueryData(size: const Size(400, 800), disableAnimations: disableAnimations),
      child: const Center(child: SettleIn(child: SizedBox.square(dimension: 100))),
    ),
  );

  Finder inTile(Type type) => find.descendant(of: find.byType(SettleIn), matching: find.byType(type));

  double opacity(WidgetTester tester) => tester.widget<Opacity>(inTile(Opacity)).opacity;

  double scale(WidgetTester tester) => tester.widget<Transform>(inTile(Transform)).transform.entry(0, 0);

  testWidgets('a tile settles in from its start scale and opacity to full', (tester) async {
    await tester.pumpWidget(app());
    expect(opacity(tester), kArrivalStartOpacity);
    expect(scale(tester), closeTo(kArrivalStartScale, 1e-6));

    await tester.pumpAndSettle();
    expect(opacity(tester), 1);
    expect(scale(tester), 1);
  });

  testWidgets('with animations off, a tile is drawn settled at once', (tester) async {
    await tester.pumpWidget(app(disableAnimations: true));

    expect(opacity(tester), 1);
    expect(scale(tester), 1);
  });
}
