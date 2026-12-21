import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/domain/models/person.model.dart';
import 'package:immich_mobile/utils/people.utils.dart';

void main() {
  group('personNamed', () {
    const renamed = Person(id: 'renamed', name: 'Old');
    const alex = Person(id: 'alex', name: 'Alex Smith');
    const unnamed = Person(id: 'unnamed', name: '');

    test('finds another person already called the new name, whatever its case and spacing', () {
      expect(personNamed(' alex smith ', among: [renamed, alex, unnamed], except: renamed), alex);
    });

    test('finds nobody for a name no one else has', () {
      expect(personNamed('Sam', among: [renamed, alex], except: renamed), isNull);
    });

    test('never offers the renamed person themself', () {
      expect(personNamed('Old', among: [renamed], except: renamed), isNull);
    });

    test('never matches an empty name to the unnamed', () {
      expect(personNamed('  ', among: [renamed, unnamed], except: renamed), isNull);
    });
  });
}
