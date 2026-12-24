import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/domain/utils/capture_time.dart';

const _shanghai = Duration(hours: 8);
const _india = Duration(hours: 5, minutes: 30);
const _adelaide = Duration(hours: 9, minutes: 30);
const _newfoundland = Duration(hours: -3, minutes: -30);

Duration Function(DateTime) _phoneAt(Duration offset) =>
    (_) => offset;

// London: UTC+1 from the last Sunday of March to the last Sunday of October, as in 2025.
Duration _london(DateTime instant) =>
    instant.isAfter(DateTime.utc(2025, 3, 30, 1)) && instant.isBefore(DateTime.utc(2025, 10, 26, 1))
    ? const Duration(hours: 1)
    : Duration.zero;

void main() {
  test('isoWithOffset writes the clock at the offset, on either side of UTC', () {
    final instant = DateTime.utc(2025, 1, 1, 23, 30);

    expect(isoWithOffset(instant, _india), '2025-01-02T05:00:00.000+05:30');
    expect(isoWithOffset(instant, _newfoundland), '2025-01-01T20:00:00.000-03:30');
  });

  group('shownTime', () {
    final evening = DateTime.utc(2025, 1, 1, 23, 30);

    test("keeps the place's clock and labels it when the phone's offset differs", () {
      final shown = shownTime(evening, _shanghai, whereTaken: true, phoneOffsetAt: _london);

      expect(shown.wallClock, evening);
      expect(shown.zone, gmtLabel(_shanghai));
    });

    test("is unlabelled when the phone's offset is the place's", () {
      final shown = shownTime(evening, _shanghai, whereTaken: true, phoneOffsetAt: _phoneAt(_shanghai));

      expect(shown, (wallClock: evening, zone: null));
    });

    test('compares with the phone at the moment taken, so summer at home is unlabelled in winter', () {
      final summerAfternoon = DateTime.utc(2025, 7, 1, 15);

      expect(
        shownTime(summerAfternoon, const Duration(hours: 1), whereTaken: true, phoneOffsetAt: _london).zone,
        isNull,
      );
      expect(shownTime(evening, const Duration(hours: 1), whereTaken: true, phoneOffsetAt: _london).zone, isNotNull);
    });

    test('labels half-hour zones', () {
      expect(shownTime(evening, _india, whereTaken: true, phoneOffsetAt: _london).zone, gmtLabel(_india));
      expect(shownTime(evening, _adelaide, whereTaken: true, phoneOffsetAt: _london).zone, gmtLabel(_adelaide));
    });

    test("reads only the clock's fields, not its zone", () {
      final asLocal = DateTime(2025, 1, 1, 23, 30);

      expect(shownTime(asLocal, _shanghai, whereTaken: true, phoneOffsetAt: _london).wallClock, evening);
    });

    test('shows an unknown zone as the clock read, unlabelled, either way', () {
      for (final whereTaken in [true, false]) {
        expect(shownTime(evening, null, whereTaken: whereTaken, phoneOffsetAt: _phoneAt(_shanghai)), (
          wallClock: evening,
          zone: null,
        ));
      }
    });

    test("without whereTaken shows the instant on the phone's clock, unlabelled", () {
      final shown = shownTime(evening, _shanghai, whereTaken: false, phoneOffsetAt: _phoneAt(_adelaide));

      expect(shown, (wallClock: evening.subtract(_shanghai).add(_adelaide), zone: null));
    });
  });

  group('gmtLabel', () {
    test('drops zero minutes and pads the rest', () {
      expect(gmtLabel(_shanghai), 'GMT+8');
      expect(gmtLabel(_india), 'GMT+5:30');
      expect(gmtLabel(const Duration(hours: 5, minutes: 45)), 'GMT+5:45');
      expect(gmtLabel(_newfoundland), 'GMT-3:30');
      expect(gmtLabel(const Duration(hours: -10)), 'GMT-10');
      expect(gmtLabel(Duration.zero), 'GMT');
    });
  });
}
