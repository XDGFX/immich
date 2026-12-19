import 'dart:ui';

import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/presentation/widgets/navigation/tab_emphasis.widget.dart';

void main() {
  group('emphasisRectAt', () {
    const slots = [Rect.fromLTRB(0, 0, 40, 20), Rect.fromLTRB(50, 0, 150, 20), Rect.fromLTRB(160, 0, 180, 20)];

    test('is on a slot at a whole number', () {
      expect(emphasisRectAt(slots, 1), slots[1]);
    });

    test('is part of the way between the two slots it lies between', () {
      expect(emphasisRectAt(slots, 1.5), const Rect.fromLTRB(105, 0, 165, 20));
    });

    test('stops at the first and the last slot', () {
      expect(emphasisRectAt(slots, -0.5), slots.first);
      expect(emphasisRectAt(slots, 2.5), slots.last);
    });
  });
}
