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

/// [instant] as the clock read [offset] from UTC, in ISO 8601: `2026-12-15T07:12:38.998+08:00`.
String isoWithOffset(DateTime instant, Duration offset) {
  final clock = instant.toUtc().add(offset).toIso8601String();
  final minutes = offset.inMinutes.abs();
  String pad(int value) => value.toString().padLeft(2, '0');
  final sign = offset.isNegative ? '-' : '+';
  return '${clock.substring(0, clock.length - 1)}$sign${pad(minutes ~/ 60)}:${pad(minutes % 60)}';
}
