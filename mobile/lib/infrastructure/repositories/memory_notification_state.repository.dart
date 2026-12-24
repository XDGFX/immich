import 'package:drift/drift.dart';
import 'package:immich_mobile/data/db/main/database.dart';
import 'package:immich_mobile/data/db/main/table/app/settings.drift.dart';

/// Remembers which cards were opened on this phone and which card each morning's notification is for, as rows of the
/// app's settings table.
class MemoryNotificationStateRepository {
  static const _seenPrefix = 'memorySeen.';
  static const _announcedPrefix = 'memoryAnnounced.';

  /// Longer than the server keeps a memory.
  static const _keepFor = Duration(days: 60);

  final Drift _db;

  const MemoryNotificationStateRepository(this._db);

  Future<void> markSeen(String memoryId) => _save('$_seenPrefix$memoryId', null);

  Future<Set<String>> seen() async => {
    for (final row in await _rows(_seenPrefix).get()) row.key.substring(_seenPrefix.length),
  };

  Future<void> announce(DateTime day, String memoryId) => _save(_dayKey(day), memoryId);

  Future<void> withdraw(DateTime day) =>
      (_db.delete(_db.settingsEntity)..where((row) => row.key.equals(_dayKey(day)))).go();

  /// The memory each day's notification is for, whether it has been shown or is still to come.
  Future<Map<DateTime, String>> announced() async => {
    for (final row in await _rows(_announcedPrefix).get())
      DateTime.parse(row.key.substring(_announcedPrefix.length)): row.value!,
  };

  Future<void> forgetOld(DateTime now) =>
      (_db.delete(_db.settingsEntity)..where(
            (row) =>
                (row.key.like('$_seenPrefix%') | row.key.like('$_announcedPrefix%')) &
                row.updatedAt.isSmallerThanValue(now.subtract(_keepFor)),
          ))
          .go();

  /// [day] is a calendar day held as midnight UTC.
  static String _dayKey(DateTime day) => '$_announcedPrefix${day.toIso8601String()}';

  SimpleSelectStatement<$SettingsEntityTable, SettingsEntityData> _rows(String prefix) =>
      _db.select(_db.settingsEntity)..where((row) => row.key.like('$prefix%'));

  Future<void> _save(String key, String? value) => _db
      .into(_db.settingsEntity)
      .insertOnConflictUpdate(
        SettingsEntityCompanion.insert(key: key, value: Value(value), updatedAt: Value(DateTime.now())),
      );
}
