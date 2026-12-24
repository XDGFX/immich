import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/presentation/widgets/timeline/scrubber_chrome.dart';

void main() {
  testWidgets('the handle thickens while held anywhere in its touch area, and slims down again after', (tester) async {
    await tester.pumpWidget(const MaterialApp(home: Center(child: ScrubberThumb())));
    Size bar() => tester.getSize(find.byType(DecoratedBox).last);
    final resting = bar();

    final touchArea = tester.getRect(find.byType(ScrubberThumb));
    final gesture = await tester.startGesture(touchArea.topLeft + const Offset(1, 1));
    await tester.pumpAndSettle();
    expect(bar().width, greaterThan(resting.width));
    expect(tester.getRect(find.byType(ScrubberThumb)), touchArea);

    await gesture.up();
    await tester.pumpAndSettle();
    expect(bar(), resting);
  });
}
