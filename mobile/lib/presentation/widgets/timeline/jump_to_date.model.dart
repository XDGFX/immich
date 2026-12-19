import 'package:immich_mobile/domain/models/timeline.model.dart';

class JumpMonth {
  /// 1 for January to 12 for December
  final int month;
  final int assetCount;

  /// The date of the month's first bucket in timeline order, null for a month without buckets
  final DateTime? start;

  const JumpMonth({required this.month, this.assetCount = 0, this.start});
}

class JumpYear {
  final int year;

  /// All twelve months, January first
  final List<JumpMonth> months;

  const JumpYear({required this.year, required this.months});

  int get assetCount => months.fold(0, (count, month) => count + month.assetCount);
}

/// The years the timeline's dated buckets cover, newest first
List<JumpYear> groupBucketsByYear(Iterable<Bucket> buckets) {
  final monthsByYear = <int, List<JumpMonth>>{};
  for (final bucket in buckets.whereType<TimeBucket>()) {
    final months = monthsByYear.putIfAbsent(
      bucket.date.year,
      () => List.generate(DateTime.monthsPerYear, (index) => JumpMonth(month: index + 1)),
    );
    final index = bucket.date.month - 1;
    months[index] = JumpMonth(
      month: bucket.date.month,
      assetCount: months[index].assetCount + bucket.assetCount,
      start: months[index].start ?? bucket.date,
    );
  }

  final years = monthsByYear.keys.toList()..sort((a, b) => b.compareTo(a));
  return [for (final year in years) JumpYear(year: year, months: monthsByYear[year]!)];
}
