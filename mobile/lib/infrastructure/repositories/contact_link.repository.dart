import 'dart:convert';

import 'package:drift/drift.dart';
import 'package:immich_mobile/data/db/main/database.dart';
import 'package:immich_mobile/data/db/main/table/app/settings.drift.dart';
import 'package:immich_mobile/domain/models/birthday_contact.model.dart';

/// Keeps each [ContactLink] as a row of the app's settings table, so that it needs no table of its own.
class ContactLinkRepository {
  static const _keyPrefix = 'contactLink.';

  final Drift _db;

  const ContactLinkRepository(this._db);

  Future<ContactLink?> get(String personId) => _row(personId).map(_toLink).getSingleOrNull();

  Stream<ContactLink?> watch(String personId) => _row(personId).map(_toLink).watchSingleOrNull();

  Future<List<ContactLink>> getAll() =>
      (_db.select(_db.settingsEntity)..where((row) => row.key.like('$_keyPrefix%'))).map(_toLink).get();

  Future<void> save(ContactLink link) => _db.into(_db.settingsEntity).insertOnConflictUpdate(_toRow(link));

  /// Saves [link] only where the person is still linked.
  Future<void> update(ContactLink link) =>
      (_db.update(_db.settingsEntity)..where((row) => row.key.equals(_key(link.personId)))).write(_toRow(link));

  Future<void> remove(String personId) =>
      (_db.delete(_db.settingsEntity)..where((row) => row.key.equals(_key(personId)))).go();

  static String _key(String personId) => '$_keyPrefix$personId';

  SimpleSelectStatement<$SettingsEntityTable, SettingsEntityData> _row(String personId) =>
      _db.select(_db.settingsEntity)..where((row) => row.key.equals(_key(personId)));

  static SettingsEntityCompanion _toRow(ContactLink link) => .insert(
    key: _key(link.personId),
    value: Value(
      jsonEncode({
        'reference': link.contact.reference,
        'name': link.contact.name,
        'birthday': link.contact.birthday.toIso8601String(),
      }),
    ),
    updatedAt: Value(DateTime.now()),
  );

  static ContactLink _toLink(SettingsEntityData row) {
    final contact = jsonDecode(row.value!) as Map<String, dynamic>;
    return (
      personId: row.key.substring(_keyPrefix.length),
      contact: (
        reference: contact['reference'] as String,
        name: contact['name'] as String,
        birthday: DateTime.parse(contact['birthday'] as String),
      ),
    );
  }
}
