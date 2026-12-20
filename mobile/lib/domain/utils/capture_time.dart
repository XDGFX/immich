/// A photo's time as shown: the wall clock, and a label such as `GMT+8` when that clock is not the phone's own.
typedef ShownTime = ({DateTime wallClock, String? zone});

/// What to show for a photo whose clock read [wallClock] where it was taken, [offset] from UTC.
///
/// Only [wallClock]'s fields count, not its zone. A null [offset] means the zone is unknown: the clock shows as it
/// is, unlabelled. With [whereTaken] the clock stays the place's, labelled when [phoneOffsetAt] the same instant
/// differs; without it the instant shows on the phone's clock.
ShownTime shownTime(
  DateTime wallClock,
  Duration? offset, {
  required bool whereTaken,
  required Duration Function(DateTime instant) phoneOffsetAt,
}) {
  final clock = DateTime.utc(
    wallClock.year,
    wallClock.month,
    wallClock.day,
    wallClock.hour,
    wallClock.minute,
    wallClock.second,
    wallClock.millisecond,
    wallClock.microsecond,
  );
  if (offset == null) {
    return (wallClock: clock, zone: null);
  }

  final instant = clock.subtract(offset);
  final phoneOffset = phoneOffsetAt(instant);
  if (!whereTaken) {
    return (wallClock: instant.add(phoneOffset), zone: null);
  }
  return (wallClock: clock, zone: offset == phoneOffset ? null : gmtLabel(offset));
}

/// [offset] in its shortest form: `GMT`, `GMT+8`, `GMT+5:30`, `GMT-3:30`.
String gmtLabel(Duration offset) {
  if (offset == Duration.zero) {
    return 'GMT';
  }
  final minutes = offset.inMinutes.abs();
  final sign = offset.isNegative ? '-' : '+';
  final rest = minutes % 60;
  return 'GMT$sign${minutes ~/ 60}${rest == 0 ? '' : ':${rest.toString().padLeft(2, '0')}'}';
}
