/// A stretch of time on the clock where a photo was taken: from [start] up to, not including, [end].
///
/// Both are in UTC only so that no time zone moves them, as with a photo's `localDateTime`.
class WallSpan {
  /// The ends of a span with no end of its own.
  static final earliest = DateTime.utc(1800);
  static final latest = DateTime.utc(2200);

  final DateTime start;
  final DateTime end;

  const WallSpan(this.start, this.end);

  WallSpan.months(int year, int month, [int count = 1])
    : this(DateTime.utc(year, month), DateTime.utc(year, month + count));

  WallSpan.days(int year, int month, int day, [int count = 1])
    : this(DateTime.utc(year, month, day), DateTime.utc(year, month, day + count));

  /// The time on the phone's clock from [start] to [end], both included, taken as the time on a photo's clock.
  WallSpan.picked(DateTime? start, DateTime? end)
    : this(
        start == null ? earliest : _onClock(start),
        end == null ? latest : _onClock(end).add(const Duration(seconds: 1)),
      );

  static DateTime _onClock(DateTime time) =>
      DateTime.utc(time.year, time.month, time.day, time.hour, time.minute, time.second);

  bool contains(DateTime local) => !local.isBefore(start) && local.isBefore(end);

  /// [spans] in order, with any that touch joined into one.
  static List<WallSpan> joined(Iterable<WallSpan> spans) {
    final joined = <WallSpan>[];
    for (final span in spans.toList()..sort((a, b) => a.start.compareTo(b.start))) {
      final last = joined.lastOrNull;
      if (last == null || span.start.isAfter(last.end)) {
        joined.add(span);
      } else if (span.end.isAfter(last.end)) {
        joined.last = WallSpan(last.start, span.end);
      }
    }
    return joined;
  }

  /// The span in UTC, wherever in the world its clock is. No zone is a day away from UTC.
  WallSpan get anywhere => WallSpan(start.subtract(const Duration(days: 1)), end.add(const Duration(days: 1)));
}

enum Season {
  spring(3),
  summer(6),
  autumn(9),
  winter(12);

  /// The first of its three months in the northern hemisphere.
  final int _northernStart;

  const Season(this._northernStart);

  int startMonth({required bool southern}) => southern ? (_northernStart + 5) % 12 + 1 : _northernStart;

  WallSpan startingIn(int year, {required bool southern}) => WallSpan.months(year, startMonth(southern: southern), 3);
}

/// The dates a typed date stands for, which for a season depend on the hemisphere.
class DateRule {
  final List<WallSpan> _northern;
  final List<WallSpan> _southern;

  /// The months of a date that comes round every year, and its day if it has one.
  final Set<int> _northernMonths;
  final Set<int> _southernMonths;
  final int? _day;

  const DateRule._(this._northern, this._southern, this._northernMonths, this._southernMonths, this._day);

  DateRule.span(WallSpan span) : this.spans([span]);

  DateRule.spans(List<WallSpan> spans) : this._(spans, spans, const {}, const {}, null);

  DateRule.everyMonthOf(Set<int> months) : this._(const [], const [], months, months, null);

  DateRule.everyYear(int month, {int? day}) : this._(const [], const [], {month}, {month}, day);

  DateRule.everySeason(Season season)
    : this._(const [], const [], _monthsOf(season, southern: false), _monthsOf(season, southern: true), null);

  /// The months of [season] that fall in [year].
  DateRule.seasonOf(Season season, int year)
    : this._(
        _seasonIn(season, year, southern: false),
        _seasonIn(season, year, southern: true),
        const {},
        const {},
        null,
      );

  /// The latest [season] to have finished by [now], or with [current] to have begun.
  DateRule.latestSeason(Season season, DateTime now, {bool current = false})
    : this._(
        [_latest(season, now, southern: false, current: current)],
        [_latest(season, now, southern: true, current: current)],
        const {},
        const {},
        null,
      );

  bool get isEveryYear => _northernMonths.isNotEmpty;

  /// Whether a photo that [matches] tells of is in [rules], if there are any. Dates that are one stretch of time add up,
  /// and one that comes round every year narrows them.
  static bool allow(List<DateRule> rules, bool Function(DateRule rule) matches) {
    final yearly = rules.where((rule) => rule.isEveryYear);
    final once = rules.where((rule) => !rule.isEveryYear);
    return (yearly.isEmpty || yearly.any(matches)) && (once.isEmpty || once.any(matches));
  }

  bool contains(DateTime local, {required bool southern}) => isEveryYear
      ? (southern ? _southernMonths : _northernMonths).contains(local.month) && (_day == null || local.day == _day)
      : (southern ? _southern : _northern).any((span) => span.contains(local));

  /// Every span this covers in either hemisphere from [firstYear] to [lastYear].
  List<WallSpan> spansWithin({required int firstYear, required int lastYear}) => isEveryYear
      ? [
          for (var year = firstYear; year <= lastYear; year++)
            for (final month in {..._northernMonths, ..._southernMonths})
              _day == null ? WallSpan.months(year, month) : WallSpan.days(year, month, _day),
        ]
      : {
          for (final span in [..._northern, ..._southern]) (span.start, span.end): span,
        }.values.toList();

  static Set<int> _monthsOf(Season season, {required bool southern}) {
    final start = season.startMonth(southern: southern);
    return {for (var i = 0; i < 3; i++) (start + i - 1) % 12 + 1};
  }

  static List<WallSpan> _seasonIn(Season season, int year, {required bool southern}) => [
    for (final month in _monthsOf(season, southern: southern).toList()..sort()) WallSpan.months(year, month),
  ];

  static WallSpan _latest(Season season, DateTime now, {required bool southern, required bool current}) {
    final today = DateTime.utc(now.year, now.month, now.day);
    return [
      for (var year = now.year; year >= now.year - 2; year--) season.startingIn(year, southern: southern),
    ].firstWhere((span) => !(current ? span.start : span.end).isAfter(today));
  }
}
