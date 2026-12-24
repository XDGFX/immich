import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/domain/utils/scrub_axis.dart';

const tuning = ScrubTuning();

List<ScrubBucket> daysNewestFirst({required int fromYear, required int toYear, List<int> days = const [20, 10, 1]}) => [
  for (var year = toYear; year >= fromYear; year--)
    for (var month = 12; month >= 1; month--)
      for (final day in days) (date: DateTime(year, month, day), assetCount: 5),
];

ScrubAxis axisOf(List<ScrubBucket> buckets, {bool bucketsAreDays = true, double extent = 600}) => ScrubAxis(
  scrubPeriodsOf(buckets, bucketsAreDays: bucketsAreDays),
  extent: extent,
  currentYear: buckets.first.date.year,
);

void main() {
  group('scrubPeriodsOf', () {
    test('groups days into months and years, keeping bucket indices', () {
      final years = scrubPeriodsOf(daysNewestFirst(fromYear: 2025, toYear: 2026), bucketsAreDays: true);

      expect(years.map((year) => year.date.year), [2026, 2025]);
      expect(years.last.firstBucket, 36);
      expect(years.first.children.first.children.map((day) => day.date.day), [20, 10, 1]);
      expect(years.first.children[1].firstBucket, 3);
    });

    test('gives months no days when the buckets are whole months', () {
      final years = scrubPeriodsOf([(date: DateTime(2026, 3), assetCount: 4)], bucketsAreDays: false);

      expect(years.single.children.single.children, isEmpty);
    });
  });

  group('ScrubAxis', () {
    test('gives the recent months one equal slot each, then the older years', () {
      final axis = axisOf(daysNewestFirst(fromYear: 2016, toYear: 2026));
      final recent = axis.slots.take(tuning.recentMonths);

      expect(recent.every((slot) => slot.period.level == ScrubLevel.month), isTrue);
      expect(recent.map((slot) => slot.extent).toSet().length, 1);
      expect(recent.last.bottom, closeTo(axis.extent * tuning.recentShare, 1e-9));
      expect(axis.slots.skip(tuning.recentMonths).every((slot) => slot.period.level == ScrubLevel.year), isTrue);
      expect(axis.slots.last.bottom, closeTo(axis.extent, 1e-9));
    });

    test('shrinks years with age, but never below the smallest year while they fit', () {
      final axis = axisOf(daysNewestFirst(fromYear: 2010, toYear: 2026));
      final years = axis.slots.where((slot) => slot.period.level == ScrubLevel.year).toList();

      for (var i = 1; i < years.length; i++) {
        expect(years[i].extent, lessThanOrEqualTo(years[i - 1].extent));
      }
      expect(years.last.extent, greaterThanOrEqualTo(tuning.minYearExtent));
    });

    test('leaves the recent months out of the year they belong to', () {
      final buckets = [
        for (var month = 6; month >= 1; month--) (date: DateTime(2026, month, 1), assetCount: 1),
        ...daysNewestFirst(fromYear: 2024, toYear: 2025, days: [1]),
      ];
      final axis = axisOf(buckets);
      final year2025 = axis.slots.firstWhere((slot) => slot.period.level == ScrubLevel.year);

      expect(year2025.period.date.year, 2025);
      expect(year2025.period.children.length, 6);
      expect(year2025.period.firstBucket, buckets.indexWhere((bucket) => bucket.date == DateTime(2025, 6, 1)));
    });

    test('a library younger than the recent band is all months', () {
      final axis = axisOf([for (var month = 5; month >= 1; month--) (date: DateTime(2026, month, 1), assetCount: 1)]);

      expect(axis.slots.length, 5);
      expect(axis.slots.last.bottom, closeTo(axis.extent, 1e-9));
    });

    test('rests the thumb on the slot holding the bucket the timeline shows', () {
      final axis = axisOf(daysNewestFirst(fromYear: 2016, toYear: 2026));
      final slot = axis.slots[tuning.recentMonths + 2];

      expect(axis.offsetOf(slot.period.firstBucket, 0), slot.top);
      expect(axis.offsetOf(slot.period.firstBucket + slot.period.bucketCount - 1, 1), closeTo(slot.bottom, 1e-9));
    });
  });

  group('ScrubWindow', () {
    final periods = scrubPeriodsOf(daysNewestFirst(fromYear: 2026, toYear: 2026), bucketsAreDays: true).single.children;

    test('opens with the finger the same fraction through it as through the period it came from', () {
      final window = ScrubWindow.open(periods, extent: 200, trackExtent: 600, y: 300, fraction: 0.6);

      expect(window.top, 300 - 0.6 * 200);
      expect(window.indexAt(300), (0.6 * periods.length).floor());
    });

    test('stays inside the track near its ends', () {
      final window = ScrubWindow.open(periods, extent: 200, trackExtent: 600, y: 10, fraction: 0.9);

      expect(window.top, 0);
    });
  });

  group('ScrubSession', () {
    final axis = axisOf(daysNewestFirst(fromYear: 2016, toYear: 2026));
    final yearY = axis.slots[tuning.recentMonths + 1].top + 1;
    double laneEntry(int lane) => lane * tuning.laneWidth + tuning.laneHysteresis + 1;

    test('drills from a year to its months, then to a day', () {
      final session = ScrubSession(axis, y: yearY);

      session.move(y: yearY, distanceFromEdge: 0);
      expect(session.selection.level, ScrubLevel.year);

      final intoMonths = session.move(y: yearY, distanceFromEdge: laneEntry(1));
      expect(intoMonths.laneChanged, isTrue);
      expect(session.selection.level, ScrubLevel.month);
      expect(session.selection.date.year, session.slot.period.date.year);

      session.move(y: yearY, distanceFromEdge: laneEntry(2));
      expect(session.lane, 2);
      expect(session.selection.level, ScrubLevel.day);
    });

    test('has one drum for the track, months and years together, and one more for each lane inwards', () {
      final session = ScrubSession(axis, y: 1);
      List<ScrubLevel> pickedLevels() => [for (final drum in session.drums) drum.periods[drum.index].level];

      session.move(y: 1, distanceFromEdge: 0);
      expect(pickedLevels(), [ScrubLevel.month]);
      expect(session.drums.single.periods.map((period) => period.level).toSet(), {ScrubLevel.month, ScrubLevel.year});

      session.move(y: 1, distanceFromEdge: laneEntry(1));
      expect(pickedLevels(), [ScrubLevel.month, ScrubLevel.day]);

      session.move(y: 1, distanceFromEdge: 0);
      session.move(y: yearY, distanceFromEdge: 0);
      session.move(y: yearY, distanceFromEdge: laneEntry(1));
      session.move(y: yearY, distanceFromEdge: laneEntry(2));
      expect(pickedLevels(), [ScrubLevel.year, ScrubLevel.month, ScrubLevel.day]);
      final [year, month, day] = [for (final drum in session.drums) drum.periods[drum.index]];
      expect(year.children, contains(same(month)));
      expect(month.children, contains(same(day)));
      expect(day, same(session.selection));
    });

    test('a recent month goes no deeper than its days', () {
      final session = ScrubSession(axis, y: 1);

      session.move(y: 1, distanceFromEdge: laneEntry(1));
      session.move(y: 1, distanceFromEdge: laneEntry(2));

      expect(session.lane, 1);
      expect(session.selection.level, ScrubLevel.day);
    });

    test('holds the lane until the finger passes the boundary by the hysteresis', () {
      final session = ScrubSession(axis, y: yearY);

      session.move(y: yearY, distanceFromEdge: tuning.laneWidth + tuning.laneHysteresis - 1);
      expect(session.lane, 0);

      session.move(y: yearY, distanceFromEdge: laneEntry(1));
      session.move(y: yearY, distanceFromEdge: tuning.laneWidth - tuning.laneHysteresis + 1);
      expect(session.lane, 1);

      session.move(y: yearY, distanceFromEdge: tuning.laneWidth - tuning.laneHysteresis - 1);
      expect(session.lane, 0);
    });

    test('has no inner lanes when the buckets are whole months', () {
      final monthly = axisOf([
        for (var year = 2026; year >= 2010; year--)
          for (var month = 12; month >= 1; month--) (date: DateTime(year, month), assetCount: 3),
      ], bucketsAreDays: false);
      final y = monthly.slots.last.top + 1;
      final session = ScrubSession(monthly, y: y);

      session.move(y: y, distanceFromEdge: laneEntry(1));
      expect(session.lane, 1);
      session.move(y: y, distanceFromEdge: laneEntry(2));
      expect(session.lane, 1);
      expect(session.selection.level, ScrubLevel.month);
    });
  });
}
