import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/domain/models/birthday_contact.model.dart';
import 'package:immich_mobile/domain/utils/contact_birthday.dart';

void main() {
  group('parseContactBirthday', () {
    final today = DateTime(2026, 12, 24);

    for (final (raw, expected) in [
      ('1990-05-01', DateTime(1990, 5, 1)),
      ('19900501', DateTime(1990, 5, 1)),
      ('1990-05-01T00:00:00.000Z', DateTime(1990, 5, 1)),
      ('2024-02-29', DateTime(2024, 2, 29)),
      ('2026-12-24', DateTime(2026, 12, 24)),
    ]) {
      test('reads $raw', () => expect(parseContactBirthday(raw, today: today), expected));
    }

    for (final (raw, why) in [
      ('--05-01', 'has no year'),
      ('0000-05-01', 'has no year'),
      ('1604-05-01', 'has the year Apple writes for none'),
      ('2023-02-29', 'is not in the calendar'),
      ('1990-13-01', 'is not in the calendar'),
      ('2026-12-25', 'is in the future'),
      ('1 May 1990', 'is free text'),
      ('', 'is empty'),
    ]) {
      test('ignores "$raw", which $why', () => expect(parseContactBirthday(raw, today: today), isNull));
    }
  });

  group('contactsNamed', () {
    BirthdayContact contact(String name) => (reference: name, name: name, birthday: DateTime(1990));
    List<String> suggested(String name, List<String> contacts) =>
        contactsNamed(name, contacts.map(contact).toList()).map((c) => c.name).toList();

    test('puts the same name before a longer or shorter one, and leaves the others out', () {
      expect(suggested('Robin Vale', ['Robin', 'Robin Marsh', 'Robin J. Vale', 'Robin Vale', 'Casey Vale']), [
        'Robin Vale',
        'Robin',
        'Robin J. Vale',
      ]);
    });

    test('ignores case, accents, punctuation and word order', () {
      expect(suggested('Zoé Lind', ['LIND, Zoe']), ['LIND, Zoe']);
    });

    test('matches whole words only', () => expect(suggested('Rob', ['Robin Vale']), isEmpty));

    test('suggests nobody for a person or contact with no name', () {
      expect(suggested(' ', ['Robin']), isEmpty);
      expect(suggested('Robin', ['']), isEmpty);
    });
  });
}
