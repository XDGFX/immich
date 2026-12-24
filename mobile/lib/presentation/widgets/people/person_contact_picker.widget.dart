import 'package:easy_localization/easy_localization.dart';
import 'package:flutter/material.dart';
import 'package:immich_mobile/domain/models/birthday_contact.model.dart';
import 'package:immich_mobile/domain/utils/contact_birthday.dart';
import 'package:immich_mobile/extensions/build_context_extensions.dart';
import 'package:immich_mobile/extensions/datetime_extensions.dart';
import 'package:immich_mobile/extensions/string_extensions.dart';
import 'package:immich_mobile/generated/translations.g.dart';
import 'package:immich_mobile/widgets/common/search_field.dart';

/// Picks one of [contacts] for the person called [personName], with those of a matching name first.
class PersonContactPicker extends StatefulWidget {
  final String personName;
  final List<BirthdayContact> contacts;

  const PersonContactPicker({super.key, required this.personName, required this.contacts});

  @override
  State<PersonContactPicker> createState() => _PersonContactPickerState();
}

class _PersonContactPickerState extends State<PersonContactPicker> {
  late final _suggested = contactsNamed(widget.personName, widget.contacts);
  late final _others = widget.contacts.where((contact) => !_suggested.contains(contact)).toList();
  String _search = '';

  List<BirthdayContact> _found(List<BirthdayContact> contacts) {
    final wanted = _search.trim().removeDiacritics().toLowerCase();
    return contacts.where((contact) => contact.name.removeDiacritics().toLowerCase().contains(wanted)).toList();
  }

  @override
  Widget build(BuildContext context) {
    final (suggested, others) = (_found(_suggested), _found(_others));

    return Scaffold(
      appBar: AppBar(
        leading: IconButton(icon: const Icon(Icons.close), onPressed: () => Navigator.of(context).pop()),
        title: const Text('Link contact'),
      ),
      body: SafeArea(
        child: Column(
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 8, 16, 8),
              child: SearchField(
                hintText: context.t.search,
                filled: true,
                onChanged: (value) => setState(() => _search = value),
              ),
            ),
            Expanded(
              child: ListView(
                children: [
                  if (suggested.isNotEmpty) const _Heading('Suggested'),
                  for (final contact in suggested) _ContactTile(contact),
                  if (suggested.isNotEmpty && others.isNotEmpty) const _Heading('Other contacts'),
                  for (final contact in others) _ContactTile(contact),
                  Padding(
                    padding: const EdgeInsets.all(16),
                    child: Text(
                      'Only contacts whose birthday includes the year are shown.',
                      style: context.textTheme.bodySmall,
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _Heading extends StatelessWidget {
  final String text;

  const _Heading(this.text);

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.fromLTRB(16, 16, 16, 4),
    child: Text(text, style: context.textTheme.titleSmall?.copyWith(color: context.primaryColor)),
  );
}

class _ContactTile extends StatelessWidget {
  final BirthdayContact contact;

  const _ContactTile(this.contact);

  @override
  Widget build(BuildContext context) => ListTile(
    title: Text(contact.name),
    subtitle: Text(DateFormat.yMMMMd(resolvedDateTimeLocale()).format(contact.birthday)),
    onTap: () => Navigator.of(context).pop(contact),
  );
}
