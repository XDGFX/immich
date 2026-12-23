import 'package:drift/drift.dart';
import 'package:immich_mobile/data/db/util/datetime_clamp_type.dart';
import 'package:immich_mobile/data/db/util/defaults_mixin.dart';

/// A darkroom shoot. Its album is made on the first change, so [albumId] is null until then or while offline.
class DarkroomShootEntity extends Table with DriftDefaultsMixin {
  const DarkroomShootEntity();

  TextColumn get id => text()();

  TextColumn get albumId => text().nullable()();

  /// A name typed in place of the automatic one.
  TextColumn get customName => text().nullable()();

  DateTimeColumn get updatedAt => customType(clampedDateTime).withDefault(currentDateAndTime)();

  @override
  Set<Column> get primaryKey => {id};
}
