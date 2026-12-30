import 'package:flutter/material.dart';
import 'package:immich_mobile/generated/translations.g.dart';

class PersonOptionSheet extends StatelessWidget {
  const PersonOptionSheet({
    super.key,
    this.onEditName,
    this.onEditBirthday,
    this.onMerge,
    this.onHide,
    this.onLinkContact,
    this.onUnlinkContact,
    this.birthdayExists = false,
    this.linkedContact,
  });

  final VoidCallback? onEditName;
  final VoidCallback? onEditBirthday;
  final VoidCallback? onMerge;
  final VoidCallback? onHide;

  /// Null hides the entry.
  final VoidCallback? onLinkContact;
  final VoidCallback? onUnlinkContact;
  final bool birthdayExists;

  /// The name of the contact the person is linked to.
  final String? linkedContact;

  @override
  Widget build(BuildContext context) {
    final TextStyle textStyle = Theme.of(context).textTheme.bodyLarge!.copyWith(fontWeight: FontWeight.w600);

    return SafeArea(
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 24.0),
        child: ListView(
          shrinkWrap: true,
          children: [
            ListTile(
              leading: const Icon(Icons.edit),
              title: Text(context.t.edit_name, style: textStyle),
              onTap: onEditName,
            ),
            ListTile(
              leading: const Icon(Icons.cake),
              title: Text(birthdayExists ? context.t.edit_birthday : context.t.add_birthday, style: textStyle),
              onTap: onEditBirthday,
            ),
            if (linkedContact != null)
              ListTile(
                leading: const Icon(Icons.link_off_rounded),
                title: Text('Unlink contact', style: textStyle),
                subtitle: Text(linkedContact!),
                onTap: onUnlinkContact,
              )
            else if (onLinkContact != null)
              ListTile(
                leading: const Icon(Icons.contacts_outlined),
                title: Text('Link contact', style: textStyle),
                onTap: onLinkContact,
              ),
            ListTile(
              leading: const Icon(Icons.merge),
              title: Text(context.t.merge_people, style: textStyle),
              onTap: onMerge,
            ),
            ListTile(
              leading: const Icon(Icons.visibility_off_outlined),
              title: Text(context.t.hide_person, style: textStyle),
              onTap: onHide,
            ),
          ],
        ),
      ),
    );
  }
}
