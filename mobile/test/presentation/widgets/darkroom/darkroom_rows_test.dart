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
      for (var minute = 1; minute <= darkroomColumns; minute++)
        serverFile('beside-$minute', at: apart + Duration(minutes: minute)),
    ]),
  );
  final opened = groups.last.shots.first;

  test('starts below at the opened photo\'s group, with what came before it above, nearest first', () {
    final rows = darkroomRows(groups, members: opened.keys, anchorShotId: opened.id);

    expect(rows.above.map((row) => row.runtimeType), [DarkroomGapRow, DarkroomStripRow]);
    expect(rows.below.map((row) => row.runtimeType), [DarkroomHeaderRow, DarkroomTilesRow, DarkroomTilesRow]);
    expect([for (final row in rows.below.whereType<DarkroomTilesRow>()) row.shots.length], [darkroomColumns, 1]);
  });

  test('a group that is in shows its tiles, and one that is out only its strip', () {
    final members = {for (final shot in groups.first.shots) ...shot.keys};

    final rows = darkroomRows(groups, members: members, anchorShotId: opened.id);

    expect(rows.above.map((row) => row.runtimeType), [DarkroomGapRow, DarkroomTilesRow, DarkroomHeaderRow]);
    expect(rows.below.single, isA<DarkroomStripRow>());
  });
}
