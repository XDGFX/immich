import 'dart:math' as math;

import 'package:collection/collection.dart';

enum ScrubLevel { year, month, day }

typedef ScrubBucket = ({DateTime date, int assetCount});

/// A year, month or day the scrubber can land on, covering a run of the timeline's buckets.
class ScrubPeriod {
  final ScrubLevel level;
  final DateTime date;
  final int firstBucket;
  final int bucketCount;
  final int assetCount;

  /// Newest first; empty for a day, and for a month when the timeline's buckets are whole months.
  final List<ScrubPeriod> children;

  const ScrubPeriod({
    required this.level,
    required this.date,
    required this.firstBucket,
    required this.bucketCount,
    required this.assetCount,
    this.children = const [],
  });

  bool coversBucket(int bucket) => firstBucket <= bucket && bucket < firstBucket + bucketCount;

  ScrubPeriod _onlyChildren(List<ScrubPeriod> kept) => ScrubPeriod(
    level: level,
    date: date,
    firstBucket: kept.first.firstBucket,
    bucketCount: kept.map((child) => child.bucketCount).sum,
    assetCount: kept.map((child) => child.assetCount).sum,
    children: kept,
  );
}

bool isNewestFirst(List<ScrubBucket> buckets) => buckets.isEmpty || !buckets.first.date.isBefore(buckets.last.date);

/// The timeline's buckets, newest first, grouped into years of months, and of days when [bucketsAreDays].
List<ScrubPeriod> scrubPeriodsOf(List<ScrubBucket> buckets, {required bool bucketsAreDays}) {
  final years = <ScrubPeriod>[];
  var i = 0;
  while (i < buckets.length) {
    final year = buckets[i].date.year;
    final yearStart = i;
    final months = <ScrubPeriod>[];
    while (i < buckets.length && buckets[i].date.year == year) {
      final month = buckets[i].date.month;
      final monthStart = i;
      final days = <ScrubPeriod>[];
      while (i < buckets.length && buckets[i].date.year == year && buckets[i].date.month == month) {
        final bucket = buckets[i];
        days.add(
          ScrubPeriod(
            level: ScrubLevel.day,
            date: DateTime(year, month, bucket.date.day),
            firstBucket: i,
            bucketCount: 1,
            assetCount: bucket.assetCount,
          ),
        );
        i++;
      }
      months.add(
        ScrubPeriod(
          level: ScrubLevel.month,
          date: DateTime(year, month),
          firstBucket: monthStart,
          bucketCount: i - monthStart,
          assetCount: days.map((day) => day.assetCount).sum,
          children: bucketsAreDays ? days : const [],
        ),
      );
    }
    years.add(
      ScrubPeriod(
        level: ScrubLevel.year,
        date: DateTime(year),
        firstBucket: yearStart,
        bucketCount: i - yearStart,
        assetCount: months.map((month) => month.assetCount).sum,
        children: months,
      ),
    );
  }
  return years;
}

/// The numbers Cal accepted in the prototype on `prototype/timeline-scrubber`.
class ScrubTuning {
  final int recentMonths;
  final double recentShare;
  final double yearDecay;
  final double minYearExtent;
  final double photoWeight;
  final double laneWidth;
  final double laneHysteresis;
  final double monthWindowExtent;
  final double dayWindowExtent;

  const ScrubTuning({
    this.recentMonths = 12,
    this.recentShare = 0.42,
    this.yearDecay = 0.8,
    this.minYearExtent = 14,
    this.photoWeight = 0.3,
    this.laneWidth = 56,
    this.laneHysteresis = 16,
    this.monthWindowExtent = 200,
    this.dayWindowExtent = 240,
  });
}

class ScrubSlot {
  final ScrubPeriod period;
  final double top;
  final double extent;

  const ScrubSlot(this.period, this.top, this.extent);

  double get bottom => top + extent;
}

/// The outer lane: the most recent months one slot each, then the older years, each smaller with age.
class ScrubAxis {
  final List<ScrubSlot> slots;
  final double extent;
  late final List<ScrubPeriod> periods = [for (final slot in slots) slot.period];

  ScrubAxis._(this.slots, this.extent);

  factory ScrubAxis(
    List<ScrubPeriod> years, {
    required double extent,
    required int currentYear,
    ScrubTuning tuning = const ScrubTuning(),
  }) {
    final recent = years.expand((year) => year.children).take(tuning.recentMonths).toList();
    final inRecent = Set<ScrubPeriod>.identity()..addAll(recent);
    final older = [
      for (final year in years)
        if (year.children.where((month) => !inRecent.contains(month)).toList() case final kept when kept.isNotEmpty)
          year._onlyChildren(kept),
    ];

    final slots = <ScrubSlot>[];
    final recentExtent = recent.isEmpty
        ? 0.0
        : older.isEmpty
        ? extent
        : extent * tuning.recentShare;
    var top = 0.0;
    for (final month in recent) {
      final monthExtent = recentExtent / recent.length;
      slots.add(ScrubSlot(month, top, monthExtent));
      top += monthExtent;
    }

    if (older.isNotEmpty) {
      final rest = extent - top;
      final minExtent = math.min(tuning.minYearExtent, rest / older.length);
      final spare = rest - minExtent * older.length;
      final mostAssets = older.map((year) => year.assetCount).max;
      final weights = [
        for (final year in older)
          math.pow(tuning.yearDecay, currentYear - year.date.year) *
              (1 -
                  tuning.photoWeight +
                  tuning.photoWeight * (mostAssets == 0 ? 1 : math.sqrt(year.assetCount / mostAssets))),
      ];
      final totalWeight = weights.sum;
      for (final (i, year) in older.indexed) {
        final yearExtent = minExtent + spare * weights[i] / totalWeight;
        slots.add(ScrubSlot(year, top, yearExtent));
        top += yearExtent;
      }
    }

    return ScrubAxis._(slots, extent);
  }

  ScrubSlot slotAt(double y) => slots.firstWhere((slot) => y < slot.bottom, orElse: () => slots.last);

  /// Where the thumb rests while the timeline shows [bucket], [within] of the way through it.
  double offsetOf(int bucket, double within) {
    final slot = slots.firstWhereOrNull((slot) => slot.period.coversBucket(bucket));
    if (slot == null) {
      return bucket < (slots.firstOrNull?.period.firstBucket ?? 0) ? 0 : extent;
    }
    return slot.top +
        slot.extent * (bucket - slot.period.firstBucket + within.clamp(0.0, 1.0)) / slot.period.bucketCount;
  }
}

/// An inner lane: the months of a year or the days of a month, spread over a fixed height.
class ScrubWindow {
  final List<ScrubPeriod> periods;
  final double top;
  final double extent;

  const ScrubWindow._(this.periods, this.top, this.extent);

  /// Placed so the finger at [y] sits [fraction] of the way down it, as it sat in the period it opened from.
  factory ScrubWindow.open(
    List<ScrubPeriod> periods, {
    required double extent,
    required double trackExtent,
    required double y,
    required double fraction,
  }) {
    final windowExtent = math.min(extent, trackExtent);
    final top = (y - fraction * windowExtent).clamp(0.0, trackExtent - windowExtent);
    return ScrubWindow._(periods, top, windowExtent);
  }

  double get slotExtent => extent / periods.length;

  int indexAt(double y) => ((y - top) / slotExtent).floor().clamp(0, periods.length - 1);

  double fractionAt(double y) => ((y - top) / slotExtent - indexAt(y)).clamp(0.0, 1.0);
}

/// The periods one lane offers, and which of them the drag is on.
typedef ScrubDrum = ({List<ScrubPeriod> periods, int index});

typedef ScrubStep = ({bool laneChanged, bool selectionChanged});

/// One drag of the scrubber: which lane the finger is in, the windows it has opened, and what it has landed on.
class ScrubSession {
  final ScrubAxis axis;
  final ScrubTuning tuning;
  final List<ScrubWindow> windows = [];
  ScrubSlot slot;
  late ScrubPeriod selection = slot.period;

  ScrubSession(this.axis, {required double y, this.tuning = const ScrubTuning()})
    : slot = axis.slotAt(y.clamp(0.0, axis.extent));

  int get lane => windows.length;

  /// One drum per lane, outermost first: the track, then each window opened from it.
  List<ScrubDrum> get drums => [
    (periods: axis.periods, index: axis.slots.indexOf(slot)),
    for (final (i, window) in windows.indexed)
      (
        periods: window.periods,
        index: window.periods.indexWhere(
          (period) => i + 1 < windows.length
              ? identical(period.children, windows[i + 1].periods)
              : identical(period, selection),
        ),
      ),
  ];

  int get deepestLane {
    final children = slot.period.children;
    if (children.isEmpty) {
      return 0;
    }
    return children.first.children.isEmpty ? 1 : 2;
  }

  ScrubStep move({required double y, required double distanceFromEdge}) {
    final clampedY = y.clamp(0.0, axis.extent);
    final laneBefore = lane;
    final selectionBefore = selection;

    if (lane == 0) {
      slot = axis.slotAt(clampedY);
    }
    if (lane < deepestLane && distanceFromEdge > (lane + 1) * tuning.laneWidth + tuning.laneHysteresis) {
      _open(clampedY);
    } else if (lane > 0 && distanceFromEdge < lane * tuning.laneWidth - tuning.laneHysteresis) {
      windows.removeLast();
      if (lane == 0) {
        slot = axis.slotAt(clampedY);
      }
    }

    selection = windows.isEmpty ? slot.period : windows.last.periods[windows.last.indexAt(clampedY)];
    return (laneChanged: lane != laneBefore, selectionChanged: !identical(selection, selectionBefore));
  }

  void _open(double y) {
    final List<ScrubPeriod> periods;
    final double fraction;
    if (windows.isEmpty) {
      periods = slot.period.children;
      fraction = slot.extent == 0 ? 0 : (y - slot.top) / slot.extent;
    } else {
      final parent = windows.last;
      periods = parent.periods[parent.indexAt(y)].children;
      fraction = parent.fractionAt(y);
    }
    if (periods.isEmpty) {
      return;
    }
    final extent = periods.first.level == ScrubLevel.day ? tuning.dayWindowExtent : tuning.monthWindowExtent;
    windows.add(ScrubWindow.open(periods, extent: extent, trackExtent: axis.extent, y: y, fraction: fraction));
  }
}
