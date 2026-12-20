import 'package:drift/drift.dart';
import 'package:flutter/foundation.dart';
import 'package:immich_mobile/data/db/main/database.dart';
import 'package:immich_mobile/data/db/main/table/app/settings.drift.dart';
import 'package:immich_mobile/domain/models/personal_setting.model.dart';

/// Keeps [PersonalSettings] in the app's settings table, beside upstream's settings, with a row only for a setting
/// that is off.
class PersonalSettingsRepository {
  final Drift _db;
  PersonalSettings _snapshot = const PersonalSettings();

  PersonalSettingsRepository._(this._db);

  static PersonalSettingsRepository? _instance;

  static PersonalSettingsRepository? get maybeInstance => _instance;

  /// The settings as last read in this isolate; all on where the database was never opened, as in most tests.
  static PersonalSettings get current => _instance?._snapshot ?? const PersonalSettings();

  static Future<PersonalSettingsRepository> ensureInitialized(Drift db) async {
    final instance = _instance ?? PersonalSettingsRepository._(db);
    instance._snapshot = _build(await instance._rows().get());
    return _instance = instance;
  }

  @visibleForTesting
  static void reset() => _instance = null;

  PersonalSettings get snapshot => _snapshot;

  Stream<PersonalSettings> watch() => _rows().watch().map((rows) => _snapshot = _build(rows));

  Future<void> write(PersonalSetting setting, bool isOn) async {
    if (isOn) {
      await (_db.delete(_db.settingsEntity)..where((row) => row.key.equals(setting.storageKey))).go();
    } else {
      await _db
          .into(_db.settingsEntity)
          .insertOnConflictUpdate(
            SettingsEntityCompanion.insert(
              key: setting.storageKey,
              value: const Value('false'),
              updatedAt: Value(DateTime.now()),
            ),
          );
    }
    _snapshot = _snapshot.withValue(setting, isOn);
  }

  Selectable<SettingsEntityData> _rows() =>
      _db.select(_db.settingsEntity)
        ..where((row) => row.key.isIn([for (final setting in PersonalSetting.values) setting.storageKey]));

  static PersonalSettings _build(List<SettingsEntityData> rows) => .off([
    for (final row in rows)
      if (row.value == 'false') ?PersonalSetting.fromStorageKey(row.key),
  ]);
}
