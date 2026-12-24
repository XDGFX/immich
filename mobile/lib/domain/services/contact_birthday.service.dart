import 'package:immich_mobile/constants/enums.dart';
import 'package:immich_mobile/data/server/person.dart';
import 'package:immich_mobile/data/store/person.dart';
import 'package:immich_mobile/domain/models/birthday_contact.model.dart';
import 'package:immich_mobile/domain/models/personal_setting.model.dart';
import 'package:immich_mobile/infrastructure/repositories/contact.repository.dart';
import 'package:immich_mobile/infrastructure/repositories/contact_link.repository.dart';
import 'package:immich_mobile/infrastructure/repositories/personal_settings.repository.dart';
import 'package:logging/logging.dart';

/// Gives people the birthdays of the phone contacts they are linked to.
///
/// A birth date that did not come from the link is never replaced without asking, which is what a [BirthdayConflict]
/// is for.
class ContactBirthdayService {
  final ContactRepository _contacts;
  final ContactLinkRepository _links;
  final PersonApiRepository _personApi;
  final PersonMutations _people;

  static final _log = Logger('ContactBirthdayService');

  const ContactBirthdayService(this._contacts, this._links, this._personApi, this._people);

  Future<DevicePermissionStatus> requestAccess() => _contacts.requestAccess();

  Future<List<BirthdayContact>> contacts() => _contacts.getAll();

  /// Links the person to [contact] and gives them its birthday, or returns the conflict and links nothing.
  Future<BirthdayConflict?> link(String personId, BirthdayContact contact, {bool overwrite = false}) async {
    final current = await _birthDateOnServer(personId);
    if (current != null && !current.isSameDate(contact.birthday) && !overwrite) {
      return (personId: personId, typed: current, contact: contact);
    }

    if (!contact.birthday.isSameDate(current)) {
      await _people.updateBirthday(personId, contact.birthday);
    }
    await _links.save((personId: personId, contact: contact));
    return null;
  }

  Future<void> unlink(String personId) => _links.remove(personId);

  /// Brings every linked person up to date with their contact. Conflicts wait for the person's page, through [sync].
  Future<void> syncAll() async {
    final links = await _links.getAll();
    if (links.isEmpty || !await _canSync()) {
      return;
    }

    for (final link in links) {
      try {
        await _sync(link);
      } catch (error, stack) {
        _log.warning('Could not bring a linked birthday up to date', error, stack);
      }
    }
  }

  /// Brings one person up to date with their contact, if they have one, or returns the conflict to ask about.
  Future<BirthdayConflict?> sync(String personId) async {
    final link = await _links.get(personId);
    return link == null || !await _canSync() ? null : await _sync(link);
  }

  Future<void> takeContact(BirthdayConflict conflict) async {
    await _people.updateBirthday(conflict.personId, conflict.contact.birthday);
    await _links.update((personId: conflict.personId, contact: conflict.contact));
  }

  /// Leaves the typed birth date until the contact changes again.
  Future<void> keepTyped(BirthdayConflict conflict) =>
      _links.update((personId: conflict.personId, contact: conflict.contact));

  Future<BirthdayConflict?> _sync(ContactLink link) async {
    final contact = await _contacts.get(link.contact.reference);
    if (contact == null || contact == link.contact) {
      return null;
    }

    if (!contact.birthday.isSameDate(link.contact.birthday)) {
      final current = await _birthDateOnServer(link.personId);
      if (!contact.birthday.isSameDate(current)) {
        if (current != null && !current.isSameDate(link.contact.birthday)) {
          return (personId: link.personId, typed: current, contact: contact);
        }
        if (await _links.get(link.personId) == null) {
          return null;
        }
        await _people.updateBirthday(link.personId, contact.birthday);
      }
    }
    await _links.update((personId: link.personId, contact: contact));
    return null;
  }

  /// Asks the server, as a birth date typed elsewhere may not have synced to the phone yet.
  Future<DateTime?> _birthDateOnServer(String personId) async => (await _personApi.get(personId)).birthDate;

  Future<bool> _canSync() async =>
      PersonalSettingsRepository.current[PersonalSetting.birthdaysFromContacts] && await _contacts.hasAccess();
}
