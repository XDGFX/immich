import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/domain/utils/darkroom.dart';
import 'package:immich_mobile/presentation/widgets/darkroom/darkroom_rows.dart';

import '../../../domain/utils/darkroom_fixtures.dart';

void main() {
  final apart = darkroomGroupGap * 2;
  final groups = darkroomGroups(
    darkroomShots([
      serverFile('earlier'),
      serverFile('opened', at: apart),
      serverFile('beside', at: apart + const Duration(minutes: 1)),
      serverFile('third', at: apart + const Duration(minutes: 2)),
    ]),
  );
  final opened = groups.last.shots.first;

  test('starts below at the opened photo\'s group, with what came before it above, nearest first', () {
    final rows = darkroomRows(groups, members: opened.keys, columns: 2, anchorShotId: opened.id);

    expect(rows.above.map((row) => row.runtimeType), [DarkroomGapRow, DarkroomStripRow]);
    expect(rows.below.map((row) => row.runtimeType), [DarkroomHeaderRow, DarkroomTilesRow, DarkroomTilesRow]);
    expect([for (final row in rows.below.whereType<DarkroomTilesRow>()) row.shots.length], [2, 1]);
  });

  test('a group that is in shows its tiles, and one that is out only its strip', () {
    final members = {for (final shot in groups.first.shots) ...shot.keys};

    final rows = darkroomRows(groups, members: members, columns: 3, anchorShotId: opened.id);

    expect(rows.above.map((row) => row.runtimeType), [DarkroomGapRow, DarkroomTilesRow, DarkroomHeaderRow]);
    expect(rows.below.single, isA<DarkroomStripRow>());
  });
}
