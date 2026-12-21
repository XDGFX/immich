import 'package:collection/collection.dart';
import 'package:flutter/material.dart';
import 'package:immich_mobile/domain/models/person.model.dart';
import 'package:immich_mobile/generated/translations.g.dart';
import 'package:immich_mobile/presentation/widgets/people/person_edit_birthday_modal.widget.dart';
import 'package:immich_mobile/presentation/widgets/people/person_edit_name_modal.widget.dart';

/// The person's new name, and the person they were merged into when another already had it
typedef PersonNameChange = ({String name, Person? mergedInto});

String? formatAge(DateTime birthDate, DateTime referenceDate) {
  final int ageInYears = _calculateAge(birthDate, referenceDate);
  final int ageInMonths = _calculateAgeInMonths(birthDate, referenceDate);

  if (ageInYears < 0) {
    return null;
  }

  final t = StaticTranslations.instance;
  if (ageInMonths <= 11) {
    return t.person_age_months(months: ageInMonths);
  } else if (ageInMonths > 12 && ageInMonths <= 23) {
    return t.person_age_year_months(months: ageInMonths - 12);
  } else {
    return t.person_age_years(years: ageInYears);
  }
}

int _calculateAge(DateTime birthDate, DateTime referenceDate) {
  int age = referenceDate.year - birthDate.year;
  if (referenceDate.month < birthDate.month ||
      (referenceDate.month == birthDate.month && referenceDate.day < birthDate.day)) {
    age--;
  }
  return age;
}

int _calculateAgeInMonths(DateTime birthDate, DateTime referenceDate) {
  return (referenceDate.year - birthDate.year) * 12 +
      referenceDate.month -
      birthDate.month -
      (referenceDate.day < birthDate.day ? 1 : 0);
}

/// The person among [among], other than [except], already called [name]
Person? personNamed(String name, {required List<Person> among, required Person except}) {
  final wanted = name.trim().toLowerCase();
  if (wanted.isEmpty) {
    return null;
  }
  return among.firstWhereOrNull((person) => person.id != except.id && person.name.trim().toLowerCase() == wanted);
}

/// Asks whether to go ahead with an irreversible merge
Future<bool> confirmPeopleMerge(BuildContext context) async =>
    await showDialog<bool>(
      context: context,
      useRootNavigator: false,
      builder: (context) => AlertDialog(
        title: Text(context.t.merge_people),
        content: Text(context.t.merge_people_prompt),
        actions: [
          TextButton(onPressed: () => Navigator.of(context).pop(false), child: Text(context.t.no)),
          TextButton(onPressed: () => Navigator.of(context).pop(true), child: Text(context.t.yes)),
        ],
      ),
    ) ??
    false;

Future<PersonNameChange?> showNameEditModal(BuildContext context, Person person) {
  return showDialog<PersonNameChange?>(
    context: context,
    useRootNavigator: false,
    builder: (BuildContext context) {
      return PersonNameEditForm(person: person);
    },
  );
}

Future<DateTime?> showBirthdayEditModal(BuildContext context, Person person) {
  return showDialog<DateTime?>(
    context: context,
    useRootNavigator: false,
    builder: (BuildContext context) {
      return PersonBirthdayEditForm(person: person);
    },
  );
}
