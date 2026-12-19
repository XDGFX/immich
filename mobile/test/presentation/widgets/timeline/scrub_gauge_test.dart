import 'dart:math' as math;

import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/presentation/widgets/timeline/scrub_gauge.widget.dart';
import 'package:immich_mobile/presentation/widgets/timeline/scrub_speed.dart';

void main() {
  group('scrubFineness', () {
    test('runs from 0 at full speed to 1 at the slowest rate, and no further', () {
      expect(scrubFineness(1.0), 0.0);
      expect(scrubFineness(kScrubSlowestRate), 1.0);
      expect(scrubFineness(2.0), 0.0);
      expect(scrubFineness(kScrubSlowestRate / 2), 1.0);
    });

    test('rises equally for equal ratios of rate', () {
      expect(scrubFineness(math.sqrt(kScrubSlowestRate)), closeTo(0.5, 1e-9));
    });
  });

  group('scrubGaugeAt', () {
    test('packs the ticks and hides the word at full speed', () {
      final gauge = scrubGaugeAt(scrubFineness(1.0));

      expect(gauge.tickSpacing, kScrubGaugeCoarseSpacing);
      expect(gauge.wordOpacity, 0.0);
    });

    test('opens the ticks and shows the word at the slowest rate', () {
      final gauge = scrubGaugeAt(scrubFineness(kScrubSlowestRate));

      expect(gauge.tickSpacing, closeTo(kScrubGaugeFineSpacing, 1e-9));
      expect(gauge.wordOpacity, 1.0);
    });

    test('opens the ticks by equal ratios for equal steps of fineness', () {
      expect(
        scrubGaugeAt(0.5).tickSpacing,
        closeTo(math.sqrt(kScrubGaugeCoarseSpacing * kScrubGaugeFineSpacing), 1e-9),
      );
    });

    test('keeps the word out until the fine end, then brings it in gradually', () {
      const halfWayIn = (kScrubGaugeWordFrom + kScrubGaugeWordFull) / 2;

      expect(scrubGaugeAt(kScrubGaugeWordFrom).wordOpacity, 0.0);
      expect(scrubGaugeAt(halfWayIn).wordOpacity, closeTo(0.5, 1e-9));
      expect(scrubGaugeAt(kScrubGaugeWordFull).wordOpacity, 1.0);
    });

    test('changes a little at a time as the finger moves away from the edge', () {
      const width = 400.0;
      // A step from packed to open would be the whole of this in one pixel
      const largestStep = (kScrubGaugeFineSpacing - kScrubGaugeCoarseSpacing) / 20;
      double spacingAt(double distance) =>
          scrubGaugeAt(scrubFineness(scrubRate(distanceFromEdge: distance, width: width))).tickSpacing;

      for (var distance = 0.0; distance < width; distance++) {
        final step = spacingAt(distance + 1) - spacingAt(distance);
        expect(step, inInclusiveRange(0.0, largestStep), reason: '$distance px from the edge');
      }
    });
  });
}
