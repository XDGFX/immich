import 'package:immich_mobile/constants/enums.dart';
import 'package:immich_mobile/domain/models/birthday_contact.model.dart';
import 'package:immich_mobile/domain/utils/contact_birthday.dart';
import 'package:immich_mobile/platform/contacts_api.g.dart';
import 'package:immich_mobile/repositories/permission.repository.dart';

/// The phone's contacts that hold a full birthday.
class ContactRepository {
  final ContactsApi _api;
  final DevicePermissionRepository _permissions;

  const ContactRepository(this._api, this._permissions);

  Future<bool> hasAccess() async => (await _permissions.getStatus(.contacts)).hasAccess;

  Future<DevicePermissionStatus> requestAccess() => _permissions.request(.contacts);

  Future<List<BirthdayContact>> getAll() async => [
    for (final contact in await _api.birthdayContacts()) ?_toBirthdayContact(contact),
  ];

  Future<BirthdayContact?> get(String reference) async {
    final contact = await _api.birthdayContact(reference);
    return contact == null ? null : _toBirthdayContact(contact);
  }

  static BirthdayContact? _toBirthdayContact(PhoneContact contact) {
    final today = DateTime.now();
    final birthday = contact.birthdays.map((raw) => parseContactBirthday(raw, today: today)).nonNulls.firstOrNull;
    return birthday == null ? null : (reference: contact.reference, name: contact.name, birthday: birthday);
  }
}
