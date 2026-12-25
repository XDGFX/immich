import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/domain/models/search_term.model.dart';
import 'package:immich_mobile/domain/utils/search_names.dart';
import 'package:immich_mobile/domain/utils/typed_words.dart';

void main() {
  const almaty = PhotoPlace(city: 'Almaty', country: 'Kazakhstan');
  const bangkok = PhotoPlace(city: 'Bangkok', country: 'Thailand');
  const istanbul = PhotoPlace(city: 'Istanbul', country: 'Turkey');

  PlaceTerm? named(String name, List<PhotoPlace> places) => SearchNames(places: places)[nameKey(name)]?.placeTerm(name);

  test('a part of the world holds the countries in it and no others', () {
    final term = named('central asia', [almaty, bangkok])!;

    expect(term.label, 'Central Asia');
    expect(term.contains(almaty), isTrue);
    expect(term.contains(bangkok), isFalse);
  });

  test("a country is in its part of the world by any of the country's names", () {
    expect(named('Middle East', [istanbul])!.contains(istanbul), isTrue);
  });

  test('a part of the world with no photos in it is not a place', () {
    expect(named('Central Asia', [bangkok]), isNull);
  });
}
