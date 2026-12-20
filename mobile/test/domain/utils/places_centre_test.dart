import 'dart:math';

import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/domain/utils/places_centre.dart';

/// Answers [index] and records the bound it was asked for.
class _FixedRandom implements Random {
  _FixedRandom(this.index);

  final int index;
  final bounds = <int>[];

  @override
  int nextInt(int max) {
    bounds.add(max);
    return index;
  }

  @override
  double nextDouble() => throw UnimplementedError();

  @override
  bool nextBool() => throw UnimplementedError();
}

void main() {
  const lisbon = (latitude: 38.72, longitude: -9.14);
  const oslo = (latitude: 59.91, longitude: 10.75);
  const quito = (latitude: -0.18, longitude: -78.47);

  test('no places gives no centre', () {
    expect(pickPlacesCentre(const [], const {}, _FixedRandom(0)), isNull);
  });

  test('one place gives its photo', () {
    final random = _FixedRandom(0);

    expect(pickPlacesCentre(const [('Lisbon', 'a1')], const {'a1': lisbon}, random), lisbon);
    expect(random.bounds, [1]);
  });

  test('several places: the random index picks a place, drawn from one per place', () {
    const places = [('Lisbon', 'a1'), ('Oslo', 'a2'), ('Quito', 'a3')];
    const positions = {'a1': lisbon, 'a2': oslo, 'a3': quito};
    final random = _FixedRandom(2);

    expect(pickPlacesCentre(places, positions, random), quito);
    expect(random.bounds, [3]);
  });

  test('a place whose photo lacks coordinates is skipped', () {
    const places = [('Nowhere', 'a0'), ('Oslo', 'a2')];
    final random = _FixedRandom(0);

    expect(pickPlacesCentre(places, const {'a2': oslo}, random), oslo);
    expect(random.bounds, [1]);
  });

  test('places whose photos all lack coordinates give no centre', () {
    expect(pickPlacesCentre(const [('Nowhere', 'a0')], const {}, _FixedRandom(0)), isNull);
  });
}
