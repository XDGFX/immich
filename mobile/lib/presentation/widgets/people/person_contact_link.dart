import 'package:easy_localization/easy_localization.dart';
import 'package:flutter/material.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/constants/enums.dart';
import 'package:immich_mobile/domain/models/birthday_contact.model.dart';
import 'package:immich_mobile/domain/models/person.model.dart';
import 'package:immich_mobile/extensions/datetime_extensions.dart';
import 'package:immich_mobile/generated/translations.g.dart';
import 'package:immich_mobile/presentation/widgets/people/person_contact_picker.widget.dart';
import 'package:immich_mobile/providers/infrastructure/contact_birthday.provider.dart';
import 'package:immich_mobile/repositories/permission.repository.dart';
import 'package:immich_mobile/widgets/common/immich_toast.dart';
import 'package:logging/logging.dart';

final _log = Logger('PersonContactLink');

/// Has the user pick a contact for [person] and takes its birthday, asking for the contacts permission first.
Future<void> linkContact(BuildContext context, WidgetRef ref, Person person) async {
  final service = ref.read(contactBirthdayServiceProvider);
  final permissions = ref.read(permissionRepositoryProvider);
  try {
    final access = await service.requestAccess();
    if (!context.mounted) {
      return;
    }
    if (!access.hasAccess) {
      if (access != DevicePermissionStatus.permanentlyDenied) {
        ImmichToast.show(context: context, msg: 'Linking needs access to your contacts');
      } else if (await _askForSettings(context)) {
        await permissions.openSettings();
      }
      return;
    }

    final contacts = await service.contacts();
    if (!context.mounted) {
      return;
    }
    final contact = await Navigator.of(context).push<BirthdayContact>(
      MaterialPageRoute(
        fullscreenDialog: true,
        builder: (_) => PersonContactPicker(personName: person.name, contacts: contacts),
      ),
    );
    if (contact == null) {
      return;
    }

    final conflict = await service.link(person.id, contact);
    if (conflict != null) {
      if (!context.mounted) {
        return;
      }
      final replace = await _askToReplace(context, conflict, no: context.t.cancel);
      if (replace != true) {
        return;
      }
      await service.link(person.id, contact, overwrite: true);
    }
    if (context.mounted) {
      ImmichToast.show(context: context, msg: 'Linked to ${contact.name}', toastType: ToastType.success);
    }
  } catch (error, stack) {
    _log.warning('Could not link a contact', error, stack);
    if (context.mounted) {
      ImmichToast.show(context: context, msg: context.t.scaffold_body_error_occurred, toastType: ToastType.error);
    }
  }
}

/// Takes a change to [person]'s linked contact, asking when it would replace a birth date typed by hand.
Future<void> followLinkedContact(BuildContext context, WidgetRef ref, Person person) async {
  final service = ref.read(contactBirthdayServiceProvider);
  var isAnswering = false;
  try {
    final conflict = await service.sync(person.id);
    if (conflict == null || !context.mounted) {
      return;
    }

    isAnswering = true;
    final replace = await _askToReplace(context, conflict, no: context.t.keep);
    switch (replace) {
      case true:
        await service.takeContact(conflict);
      case false:
        await service.keepTyped(conflict);
      case null:
    }
  } catch (error, stack) {
    _log.warning('Could not bring a linked birthday up to date', error, stack);
    if (isAnswering && context.mounted) {
      ImmichToast.show(context: context, msg: context.t.scaffold_body_error_occurred, toastType: ToastType.error);
    }
  }
}

/// Null when dismissed without an answer.
Future<bool?> _askToReplace(BuildContext context, BirthdayConflict conflict, {required String no}) {
  final format = DateFormat.yMMMMd(resolvedDateTimeLocale());
  final (typed, contact) = (format.format(conflict.typed), format.format(conflict.contact.birthday));
  return showDialog<bool>(
    context: context,
    useRootNavigator: false,
    builder: (context) => AlertDialog(
      title: const Text('Replace birthday?'),
      content: Text('The birthday here is $typed. ${conflict.contact.name} in your contacts has $contact.'),
      actions: [
        TextButton(onPressed: () => Navigator.of(context).pop(false), child: Text(no)),
        TextButton(onPressed: () => Navigator.of(context).pop(true), child: const Text('Replace')),
      ],
    ),
  );
}

Future<bool> _askForSettings(BuildContext context) async =>
    await showDialog<bool>(
      context: context,
      useRootNavigator: false,
      builder: (context) => AlertDialog(
        title: const Text('Contacts access is off'),
        content: const Text("Allow contacts in the app's permissions to link one."),
        actions: [
          TextButton(onPressed: () => Navigator.of(context).pop(false), child: Text(context.t.cancel)),
          TextButton(onPressed: () => Navigator.of(context).pop(true), child: Text(context.t.settings)),
        ],
      ),
    ) ??
    false;
