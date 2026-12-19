import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/domain/models/timeline.model.dart';
import 'package:immich_mobile/presentation/widgets/timeline/jump_to_date.model.dart';

void main() {
  TimeBucket bucket(int year, int month, int day, int assetCount) =>
      TimeBucket(date: DateTime(year, month, day), assetCount: assetCount);

  group('groupBucketsByYear', () {
    test('lists the years newest first, whatever the order of the buckets', () {
      final years = groupBucketsByYear([bucket(2019, 6, 1, 1), bucket(2024, 6, 1, 1), bucket(2021, 6, 1, 1)]);

      expect(years.map((year) => year.year), [2024, 2021, 2019]);
    });

    test('counts a month over all its buckets and a year over all its months', () {
      final years = groupBucketsByYear([
        bucket(2024, 3, 20, 7),
        bucket(2024, 3, 5, 4),
        bucket(2024, 1, 9, 2),
        bucket(2023, 3, 1, 100),
      ]);

      final year = years.firstWhere((year) => year.year == 2024);
      expect(year.months[DateTime.march - 1].assetCount, 11);
      expect(year.months[DateTime.january - 1].assetCount, 2);
      expect(year.assetCount, 13);
    });

    test('gives every year its twelve months in calendar order, empty ones without a start', () {
      final year = groupBucketsByYear([bucket(2024, 3, 20, 7)]).single;

      expect(year.months.map((month) => month.month), List.generate(12, (index) => index + 1));
      final empty = year.months.where((month) => month.month != DateTime.march);
      expect(empty.map((month) => month.assetCount), everyElement(0));
      expect(empty.map((month) => month.start), everyElement(isNull));
    });

    test('starts a month at its first bucket in timeline order', () {
      final newestFirst = groupBucketsByYear([bucket(2024, 3, 20, 7), bucket(2024, 3, 5, 4)]).single;
      final oldestFirst = groupBucketsByYear([bucket(2024, 3, 5, 4), bucket(2024, 3, 20, 7)]).single;

      expect(newestFirst.months[DateTime.march - 1].start, DateTime(2024, 3, 20));
      expect(oldestFirst.months[DateTime.march - 1].start, DateTime(2024, 3, 5));
    });

    test('leaves out buckets without a date', () {
      expect(groupBucketsByYear(const [Bucket(assetCount: 5)]), isEmpty);
    });
  });
}
