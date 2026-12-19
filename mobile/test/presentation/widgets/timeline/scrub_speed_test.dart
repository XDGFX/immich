import 'dart:math' as math;

import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/presentation/widgets/timeline/scrub_speed.dart';

void main() {
  group('scrubRate', () {
    const width = 412.0;
    const slowestDistance = width * kScrubSlowestRateWidthFraction;

    double rateAt(double distanceFromEdge) => scrubRate(distanceFromEdge: distanceFromEdge, width: width);

    test('is full speed at the edge and across the full-speed zone', () {
      expect(rateAt(0), 1.0);
      expect(rateAt(kScrubFullRateDistance), 1.0);
    });

    test('is full speed for a finger that overshoots the edge', () {
      expect(rateAt(-20), 1.0);
    });

    test('is the geometric mean of the fastest and slowest rates half-way along the slowdown', () {
      const halfWay = (kScrubFullRateDistance + slowestDistance) / 2;

      expect(rateAt(halfWay), closeTo(math.sqrt(kScrubSlowestRate), 1e-9));
    });

    test('is slowest from half the width onwards', () {
      expect(rateAt(slowestDistance), kScrubSlowestRate);
      expect(rateAt(width), kScrubSlowestRate);
    });

    test('barely slows for a finger that strays just out of the full-speed zone', () {
      expect(rateAt(kScrubFullRateDistance + 8), greaterThan(0.95));
    });

    test('never rises and never jumps as the finger moves away from the edge', () {
      var previous = rateAt(0);
      for (var distance = 1.0; distance <= width; distance++) {
        final rate = rateAt(distance);
        expect(rate, lessThanOrEqualTo(previous), reason: 'rises at $distance');
        expect(rate / previous, greaterThan(0.95), reason: 'jumps at $distance');
        previous = rate;
      }
    });

    test('has no slowdown zone to divide by on a timeline narrower than two full-speed zones', () {
      const narrow = kScrubFullRateDistance * 1.5;

      expect(scrubRate(distanceFromEdge: kScrubFullRateDistance, width: narrow), 1.0);
      expect(scrubRate(distanceFromEdge: kScrubFullRateDistance + 1, width: narrow), kScrubSlowestRate);
    });
  });

  group('advanceScrubPosition', () {
    const trackLength = 700.0;

    double scrub(double start, List<({double delta, double rate})> moves) => moves.fold(
      start,
      (position, move) =>
          advanceScrubPosition(position: position, delta: move.delta, rate: move.rate, trackLength: trackLength),
    );

    test('follows the finger one to one at full speed', () {
      expect(scrub(100, [(delta: 30, rate: 1)]), 130);
    });

    test('moves by the rate\'s share of the finger\'s movement', () {
      expect(scrub(100, [(delta: 30, rate: 0.1)]), closeTo(103, 1e-9));
    });

    test('stops at the top of the track', () {
      expect(scrub(5, [(delta: -50, rate: 1)]), 0);
    });

    test('stops at the bottom of the track', () {
      expect(scrub(690, [(delta: 50, rate: 1)]), trackLength);
    });

    test('leaves the end of the track as soon as the finger turns back', () {
      expect(scrub(690, [(delta: 300, rate: 1), (delta: -20, rate: 1)]), trackLength - 20);
      expect(scrub(10, [(delta: -300, rate: 1), (delta: 20, rate: 1)]), 20);
    });

    test('returns to where it was when the finger retraces its path at one rate', () {
      expect(scrub(200, [(delta: 40, rate: 0.25), (delta: -40, rate: 0.25)]), closeTo(200, 1e-9));
    });

    test('keeps what was gained slowly when the finger goes back at full speed', () {
      expect(scrub(200, [(delta: 100, rate: 0.1), (delta: -100, rate: 1)]), closeTo(110, 1e-9));
    });

    test('stays at the top of a track with no length', () {
      expect(advanceScrubPosition(position: 0, delta: 10, rate: 1, trackLength: -5), 0);
    });
  });
}
