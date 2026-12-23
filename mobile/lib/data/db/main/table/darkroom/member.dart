import 'package:drift/drift.dart';
import 'package:immich_mobile/data/db/main/table/darkroom/shoot.dart';
import 'package:immich_mobile/data/db/util/defaults_mixin.dart';

/// A key of a file whose shot is in a shoot: a server id, phone id or checksum, as darkroomKeys gives them.
@TableIndex.sql('CREATE INDEX IF NOT EXISTS idx_darkroom_member_key ON darkroom_member_entity (asset_key)')
class DarkroomMemberEntity extends Table with DriftDefaultsMixin {
  const DarkroomMemberEntity();

  TextColumn get shootId => text().references(DarkroomShootEntity, #id, onDelete: KeyAction.cascade)();

  TextColumn get assetKey => text()();

  @override
  Set<Column> get primaryKey => {shootId, assetKey};
}
