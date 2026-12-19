import 'dart:math' as math;

/// The finger scrubs at full speed while it is this close to the scrubber's edge, one touch target wide
const double kScrubFullRateDistance = 48.0;

/// The slowest scrub, as a share of the finger's own movement
const double kScrubSlowestRate = 0.1;

/// The share of the timeline's width, measured from the scrubber's edge, at which the scrub is slowest
const double kScrubSlowestRateWidthFraction = 0.5;

/// How much of the finger's vertical movement the scrubber takes, from 1 at its edge down to [kScrubSlowestRate]
///
/// The rate falls by equal ratios over equal distances, eased at both ends so a wobbling finger changes it little.
double scrubRate({required double distanceFromEdge, required double width}) {
  final slowestDistance = width * kScrubSlowestRateWidthFraction;
  if (distanceFromEdge <= kScrubFullRateDistance) {
    return 1.0;
  }
  if (distanceFromEdge >= slowestDistance) {
    return kScrubSlowestRate;
  }

  final progress = (distanceFromEdge - kScrubFullRateDistance) / (slowestDistance - kScrubFullRateDistance);
  final eased = progress * progress * (3 - 2 * progress);
  return math.pow(kScrubSlowestRate, eased).toDouble();
}

/// The track position after the finger moved by [delta], kept on the track
double advanceScrubPosition({
  required double position,
  required double delta,
  required double rate,
  required double trackLength,
}) {
  return (position + delta * rate).clamp(0.0, math.max(0.0, trackLength));
}
