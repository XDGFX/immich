import 'package:collection/collection.dart';
import 'package:immich_mobile/domain/models/birthday_contact.model.dart';
import 'package:immich_mobile/extensions/string_extensions.dart';

final _fullDate = RegExp(r'^(\d{4})-?(\d{2})-?(\d{2})(?:T.*)?$');

/// Leaves out the years that stand for "no year": 0000, and Apple's 1604. The birthday picker starts here too.
const _firstYear = 1800;

/// The date in a contact's birthday, or null when it is not a full, past date.
DateTime? parseContactBirthday(String raw, {required DateTime today}) {
  final match = _fullDate.firstMatch(raw.trim());
  if (match == null) {
    return null;
  }

  final (year, month, day) = (int.parse(match[1]!), int.parse(match[2]!), int.parse(match[3]!));
  final date = DateTime(year, month, day);
  final isInCalendar = date.month == month && date.day == day;
  return isInCalendar && year >= _firstYear && !date.isAfter(today) ? date : null;
}

/// Those [among] whose name has every word of [name], or the other way round, with the same names first.
List<BirthdayContact> contactsNamed(String name, List<BirthdayContact> among) {
  final wanted = _words(name);
  if (wanted.isEmpty) {
    return const [];
  }

  final same = <BirthdayContact>[];
  final close = <BirthdayContact>[];
  for (final contact in among) {
    final words = _words(contact.name);
    if (words.isEmpty) {
      continue;
    }
    if (const SetEquality<String>().equals(words, wanted)) {
      same.add(contact);
    } else if (words.containsAll(wanted) || wanted.containsAll(words)) {
      close.add(contact);
    }
  }
  return [...same, ...close];
}

final _notWord = RegExp(r'[^\p{L}\p{M}\p{N}]+', unicode: true);

Set<String> _words(String name) =>
    name.removeDiacritics().toLowerCase().split(_notWord).where((word) => word.isNotEmpty).toSet();
