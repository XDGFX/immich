import 'package:collection/collection.dart';
import 'package:immich_mobile/domain/models/darkroom.model.dart';
import 'package:immich_mobile/domain/utils/darkroom.dart';

/// One row of the darkroom's list: rows keep the list lazy, and lay out the same whichever way it grows.
sealed class DarkroomRow {
  const DarkroomRow();
}

class DarkroomGapRow extends DarkroomRow {
  final DarkroomGroup before;
  final DarkroomGroup after;

  const DarkroomGapRow(this.before, this.after);
}

class DarkroomHeaderRow extends DarkroomRow {
  final DarkroomGroup group;

  const DarkroomHeaderRow(this.group);
}

class DarkroomTilesRow extends DarkroomRow {
  final DarkroomGroup group;
  final List<DarkroomShot> shots;

  const DarkroomTilesRow(this.group, this.shots);
}

/// A group that is out, shown as its header over a strip of its first shots.
class DarkroomStripRow extends DarkroomRow {
  final DarkroomGroup group;

  const DarkroomStripRow(this.group);
}

const darkroomColumns = 3;

/// The rows above the opened photo's group, nearest first, and the rows from that group on.
typedef DarkroomRows = ({List<DarkroomRow> above, List<DarkroomRow> below});

DarkroomRows darkroomRows(List<DarkroomGroup> groups, {required Set<String> members, required String? anchorShotId}) {
  final anchorIndex = groups.indexWhere((group) => group.shots.any((shot) => shot.id == anchorShotId));
  final split = anchorIndex < 0 ? 0 : anchorIndex;

  List<DarkroomRow> rowsOf(int index) {
    final group = groups[index];
    return [
      if (index > 0) DarkroomGapRow(groups[index - 1], group),
      if (groupMark(group, members) == GroupMark.none)
        DarkroomStripRow(group)
      else ...[
        DarkroomHeaderRow(group),
        for (final shots in group.shots.slices(darkroomColumns)) DarkroomTilesRow(group, shots),
      ],
    ];
  }

  final above = [for (var index = 0; index < split; index++) ...rowsOf(index)];
  final below = [for (var index = split; index < groups.length; index++) ...rowsOf(index)];
  if (below.firstOrNull is DarkroomGapRow) {
    above.add(below.removeAt(0));
  }
  return (above: above.reversed.toList(), below: below);
}
