import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/domain/utils/regions.dart';

void main() {
  test('a region holds what is inside its outline, and nothing in its holes', () {
    final region = Region(
      ['Ring'],
      [
        [0, 0, 10000, 0, 10000, 10000, 0, 10000],
        [4000, 4000, 6000, 4000, 6000, 6000, 4000, 6000],
      ],
    );

    expect(region.contains(2, 2), isTrue);
    expect(region.contains(5, 5), isFalse);
    expect(region.contains(2, 12), isFalse);
  });

  test('the regions in the app hold the towns known to be in them', () {
    final regions = decodeRegions(File('assets/search_regions.bin').readAsBytesSync());
    List<Region> named(String name) => regions.where((region) => region.names.contains(name)).toList();
    bool holds(String name, double latitude, double longitude) =>
        named(name).any((region) => region.contains(latitude, longitude));

    // Chamonix, Katoomba and Ambleside, then Sydney and London.
    expect(holds('Alps', 45.92, 6.87), isTrue);
    expect(holds('Blue Mountains', -33.71, 150.31), isTrue);
    expect(holds('Lake District', 54.43, -2.96), isTrue);
    expect(holds('Blue Mountains', -33.87, 151.21), isFalse);
    expect(holds('Lake District', 51.51, -0.13), isFalse);
  });
}
