import 'package:immich_mobile/domain/utils/wall_dates.dart';

enum _Unit { day, week, month, year, weekend }

typedef TypedDate = ({int length, DateRule rule});

const _months = {
  'january': 1, 'jan': 1, 'february': 2, 'feb': 2, 'march': 3, 'mar': 3, 'april': 4, 'apr': 4, 'may': 5, //
  'june': 6, 'jun': 6, 'july': 7, 'jul': 7, 'august': 8, 'aug': 8, 'september': 9, 'sept': 9, 'sep': 9, //
  'october': 10, 'oct': 10, 'november': 11, 'nov': 11, 'december': 12, 'dec': 12,
};

const _seasons = {
  'spring': Season.spring,
  'summer': Season.summer,
  'autumn': Season.autumn,
  'fall': Season.autumn,
  'winter': Season.winter,
};

/// Days with a name, without the possessives that typed words lose. "Christmas" alone is left out, as it says what a
/// photo shows: "christmas tree".
const _namedDays = {
  ['christmas', 'eve']: (month: 12, day: 24),
  ['christmas', 'day']: (month: 12, day: 25),
  ['xmas', 'eve']: (month: 12, day: 24),
  ['xmas', 'day']: (month: 12, day: 25),
  ['boxing', 'day']: (month: 12, day: 26),
  ['new', 'year', 'eve']: (month: 12, day: 31),
  ['new', 'years', 'eve']: (month: 12, day: 31),
  ['new', 'year', 'day']: (month: 1, day: 1),
  ['new', 'years', 'day']: (month: 1, day: 1),
};

/// Dates that are also other words, or names. They count only alone or after one of [_dateClues].
const _ambiguous = {'may', 'march', 'mar', 'jan', 'dec', 'sep', 'nov'};
const _dateClues = {'in', 'during', 'every', 'each', 'since', 'before', 'after', 'until', 'between', 'from'};

const _numbers = {
  'a': 1, 'an': 1, 'one': 1, 'two': 2, 'three': 3, 'four': 4, 'five': 5, 'six': 6, 'seven': 7, 'eight': 8, //
  'nine': 9, 'ten': 10, 'eleven': 11, 'twelve': 12,
};

/// Whether [word] is also the name of a month or season.
bool isMonthOrSeason(String word) => _months.containsKey(word) || _seasons.containsKey(word);

/// Reads dates out of typed words, as of [now] on the phone's clock.
class DateReader {
  static final _iso = RegExp(r'^(\d{4})-(\d{2})(?:-(\d{2}))?$');
  static final _year = RegExp(r'^(?:19|20)\d{2}$');
  static final _decade = RegExp(r'^((?:19|20)?\d0)s$');
  static final _dayOfMonth = RegExp(r'^(\d{1,2})(?:st|nd|rd|th)?$');

  final List<String> _words;
  final DateTime _today;

  DateReader(this._words, DateTime now) : _today = DateTime.utc(now.year, now.month, now.day);

  /// The longest date starting at [index], if there is one.
  TypedDate? read(int index) {
    final months = _monthsSharingYear(index);
    if (months != null) {
      return months;
    }

    final word = _wordAt(index);
    final between = word == 'between';
    final from = between || word == 'from' ? _span(index + 1) : _span(index);
    final offset = between || word == 'from' ? 1 : 0;
    if (from != null) {
      final link = index + offset + from.length;
      final joins = between ? const {'and'} : const {'to', 'until', 'till', '-'};
      final to = joins.contains(_wordAt(link)) ? _span(link + 1) : null;
      if (to != null && to.span.start.isAfter(from.span.start)) {
        return (
          length: offset + from.length + 1 + to.length,
          rule: DateRule.span(WallSpan(from.span.start, to.span.end)),
        );
      }
    }

    final bounded = switch (word) {
      'before' || 'until' || 'till' => (WallSpan span) => WallSpan(WallSpan.earliest, span.start),
      'since' => (WallSpan span) => WallSpan(span.start, WallSpan.latest),
      'after' => (WallSpan span) => WallSpan(span.end, WallSpan.latest),
      _ => null,
    };
    if (bounded != null) {
      final span = _span(index + 1) ?? _latestMonth(index + 1);
      return span == null ? null : (length: span.length + 1, rule: DateRule.span(bounded(span.span)));
    }

    if (between || word == 'from') {
      return null;
    }
    return from == null ? _repeating(index) : (length: from.length, rule: DateRule.span(from.span));
  }

  /// "June to August" and "June and July", with the year that may follow both.
  TypedDate? _monthsSharingYear(int index) {
    final clue = const {'between', 'from'}.contains(_wordAt(index)) ? 1 : 0;
    final first = _months[_wordAt(index + clue)];
    final link = _wordAt(index + clue + 1);
    final last = _months[_wordAt(index + clue + 2)];
    final isRange = const {'to', 'until', 'till', '-'}.contains(link) || (_wordAt(index) == 'between' && link == 'and');
    if (first == null || last == null || !(isRange || link == 'and' || link == 'or')) {
      return null;
    }

    final count = isRange ? (last - first) % 12 + 1 : 1;
    final year = _yearAt(index + clue + 3);
    if (year == null) {
      return (
        length: clue + 3,
        rule: DateRule.everyMonthOf({for (var i = 0; i < count; i++) (first + i - 1) % 12 + 1, last}),
      );
    }
    final start = first > last && isRange ? year - 1 : year;
    return (
      length: clue + 4,
      rule: DateRule.spans([WallSpan.months(start, first, count), if (!isRange) WallSpan.months(year, last)]),
    );
  }

  /// The latest of a month named without a year to have begun.
  ({int length, WallSpan span})? _latestMonth(int index) {
    final month = _months[_wordAt(index)];
    return month == null
        ? null
        : (length: 1, span: WallSpan.months(month <= _today.month ? _today.year : _today.year - 1, month));
  }

  String? _wordAt(int index) => index >= 0 && index < _words.length ? _words[index] : null;

  /// A date that is one stretch of time wherever the photo was taken.
  ({int length, WallSpan span})? _span(int index) {
    final word = _wordAt(index);
    if (word == null) {
      return null;
    }

    final iso = _iso.firstMatch(word);
    if (iso != null) {
      final (year, month, day) = (int.parse(iso[1]!), int.parse(iso[2]!), int.tryParse(iso[3] ?? ''));
      return month < 1 || month > 12 || (day != null && !_exists(year, month, day))
          ? null
          : (length: 1, span: day == null ? WallSpan.months(year, month) : WallSpan.days(year, month, day));
    }
    if (word == 'day' && _wordAt(index + 1) == 'before' && _wordAt(index + 2) == 'yesterday') {
      return (length: 3, span: _days(-2));
    }
    if (word == 'today' || word == 'yesterday') {
      return (length: 1, span: _days(word == 'today' ? 0 : -1));
    }

    final year = _yearAt(index);
    if (year != null) {
      return (length: 1, span: WallSpan.months(year, 1, 12));
    }
    final decade = _decade.firstMatch(word)?[1];
    if (decade != null) {
      final start = decade.length == 4 ? int.parse(decade) : _pastDecade(int.parse(decade));
      return start > _today.year ? null : (length: 1, span: WallSpan.months(start, 1, 120));
    }

    return _recent(index) ?? _ago(index) ?? _relative(index) ?? _dayOrMonth(index);
  }

  int _pastDecade(int decade) => 2000 + decade <= _today.year ? 2000 + decade : 1900 + decade;

  int? _yearAt(int index) {
    final word = _wordAt(index);
    final year = word != null && _year.hasMatch(word) ? int.parse(word) : null;
    return year == null || year > _today.year ? null : year;
  }

  int? _numberAt(int index) => _numbers[_wordAt(index)] ?? int.tryParse(_wordAt(index) ?? '');

  ({int length, WallSpan span})? _ago(int index) {
    final count = _numberAt(index);
    final unit = _unitAt(index + 1);
    if (count == null || count > 1000 || unit == null || _wordAt(index + 2) != 'ago') {
      return null;
    }
    return (length: 3, span: _unitSpan(unit, -count));
  }

  /// The last month up to today.
  ({int length, WallSpan span})? _recent(int index) {
    final most = _wordAt(index) == 'most' ? 1 : 0;
    return const {'recent', 'recently'}.contains(_wordAt(index + most))
        ? (length: most + 1, span: _trailing(_Unit.month, 1))
        : null;
  }

  /// "Last week" is the one before this, and "last 2 weeks" is the last 14 days.
  ({int length, WallSpan span})? _relative(int index) {
    final word = _wordAt(index);
    if (!const {'last', 'past', 'previous', 'this'}.contains(word)) {
      return null;
    }

    final count = word == 'this' ? null : _numberAt(index + 1);
    final countedUnit = count == null || count > 1000 ? null : _unitAt(index + 2);
    if (countedUnit != null) {
      return (length: 3, span: _trailing(countedUnit, count!));
    }

    final unit = _unitAt(index + 1);
    if (unit != null) {
      return (
        length: 2,
        span: switch (word) {
          'this' => _unitSpan(unit, 0),
          'past' when unit != _Unit.weekend => _trailing(unit, 1),
          _ => _unitSpan(unit, -1),
        },
      );
    }

    final month = _months[_wordAt(index + 1)];
    if (month == null) {
      return null;
    }
    final begun = word == 'this' ? month <= _today.month : month < _today.month;
    return (length: 2, span: WallSpan.months(begun ? _today.year : _today.year - 1, month));
  }

  _Unit? _unitAt(int index) => switch (_wordAt(index)) {
    'day' || 'days' => _Unit.day,
    'week' || 'weeks' => _Unit.week,
    'month' || 'months' => _Unit.month,
    'year' || 'years' => _Unit.year,
    'weekend' => _Unit.weekend,
    _ => null,
  };

  WallSpan _days(int offset, [int count = 1]) => WallSpan.days(_today.year, _today.month, _today.day + offset, count);

  WallSpan _unitSpan(_Unit unit, int offset) => switch (unit) {
    _Unit.day => _days(offset),
    _Unit.week => _days(1 - _today.weekday + 7 * offset, 7),
    _Unit.month => WallSpan.months(_today.year, _today.month + offset),
    _Unit.weekend => _days(DateTime.saturday - _today.weekday + 7 * offset, 2),
    _Unit.year => WallSpan.months(_today.year + offset, 1, 12),
  };

  WallSpan _trailing(_Unit unit, int count) {
    final start = switch (unit) {
      _Unit.day => DateTime.utc(_today.year, _today.month, _today.day - count),
      _Unit.week => DateTime.utc(_today.year, _today.month, _today.day - 7 * count),
      _Unit.month => DateTime.utc(_today.year, _today.month - count, _today.day),
      _ => DateTime.utc(_today.year - count, _today.month, _today.day),
    };
    return WallSpan(start, _days(0).end);
  }

  ({int length, WallSpan span})? _dayOrMonth(int index) {
    final named = _monthAndDay(index);
    if (named == null) {
      return null;
    }
    final year = _yearAt(index + named.length);
    if (year == null) {
      return null;
    }
    final day = named.day;
    return day != null && !_exists(year, named.month, day)
        ? null
        : (
            length: named.length + 1,
            span: day == null ? WallSpan.months(year, named.month) : WallSpan.days(year, named.month, day),
          );
  }

  ({int length, int month, int? day})? _monthAndDay(int index) {
    for (final MapEntry(key: words, value: date) in _namedDays.entries) {
      if (words.indexed.every((word) => _wordAt(index + word.$1) == word.$2)) {
        return (length: words.length, month: date.month, day: date.day);
      }
    }
    final month = _months[_wordAt(index)];
    if (month != null) {
      final day = _dayAt(index + 1);
      return (length: day == null ? 1 : 2, month: month, day: day);
    }
    final day = _dayAt(index);
    final of = _wordAt(index + 1) == 'of' ? 1 : 0;
    final monthAfter = _months[_wordAt(index + 1 + of)];
    return day == null || monthAfter == null ? null : (length: 2 + of, month: monthAfter, day: day);
  }

  int? _dayAt(int index) {
    final day = int.tryParse(_dayOfMonth.firstMatch(_wordAt(index) ?? '')?[1] ?? '');
    return day == null || day < 1 || day > 31 ? null : day;
  }

  static bool _exists(int year, int month, int day) => day >= 1 && DateTime.utc(year, month, day).month == month;

  /// A date that comes round every year, or goes by the hemisphere.
  TypedDate? _repeating(int index) {
    final word = _wordAt(index);
    final relative = word == 'last' || word == 'this' || word == 'previous';
    final season = _seasons[_wordAt(relative ? index + 1 : index)];
    if (season != null && relative) {
      return (length: 2, rule: DateRule.latestSeason(season, _today, current: word == 'this'));
    }
    if (season != null) {
      final of = _wordAt(index + 1) == 'of' ? 1 : 0;
      final year = _yearAt(index + 1 + of);
      if (year != null) {
        return (length: 2 + of, rule: DateRule.seasonOf(season, year));
      }
      return _isSeasonClear(index) ? (length: 1, rule: DateRule.everySeason(season)) : null;
    }

    final named = _monthAndDay(index);
    return named == null || (named.day == null && !_isClear(index))
        ? null
        : (length: named.length, rule: DateRule.everyYear(named.month, day: named.day));
  }

  /// "In summer", "the summer" and "beach summer" are dates, and a "summer dress" is not.
  bool _isSeasonClear(int index) =>
      index == _words.length - 1 || _wordAt(index - 1) == 'the' || _dateClues.contains(_wordAt(index - 1));

  bool _isClear(int index) =>
      !_ambiguous.contains(_wordAt(index)) ||
      _words.length == 1 ||
      _dateClues.contains(_wordAt(index - 1)) ||
      (_wordAt(index - 1) == 'the' && _dateClues.contains(_wordAt(index - 2)));
}
