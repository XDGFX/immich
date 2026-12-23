import 'package:drift/drift.dart';
import 'package:immich_mobile/data/db/main/table/darkroom/shoot.dart';
import 'package:immich_mobile/data/db/util/datetime_clamp_type.dart';
import 'package:immich_mobile/data/db/util/defaults_mixin.dart';

/// A key of a file whose shot a shoot sent to Lightroom, and when it last did.
class DarkroomSentEntity extends Table with DriftDefaultsMixin {
  const DarkroomSentEntity();

  TextColumn get shootId => text().references(DarkroomShootEntity, #id, onDelete: KeyAction.cascade)();

  TextColumn get assetKey => text()();

  DateTimeColumn get sentAt => customType(clampedDateTime)();

  @override
  Set<Column> get primaryKey => {shootId, assetKey};
}
