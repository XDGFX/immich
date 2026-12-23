import 'package:collection/collection.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/darkroom.model.dart';
import 'package:immich_mobile/domain/utils/lightroom_target.dart';
import 'package:immich_mobile/domain/utils/made_by.dart';
import 'package:immich_mobile/domain/utils/photo_kind.dart';

/// A gap between two shots at least this long starts a new group.
const darkroomGroupGap = Duration(minutes: 60);

const emptyShootName = 'Empty shoot';

bool _isExport(DarkroomFile file) => isLightroomExport(name: file.asset.name, software: file.software);

bool _isCameraFile(DarkroomFile file) => editAppOf(file.software) == null;

int _second(DateTime time) => time.millisecondsSinceEpoch ~/ 1000;

/// The shots [files] make, in the order they were taken.
///
/// A server stack is one shot, and so are the unstacked files of one Pixel RAW+JPEG shot. An unstacked Lightroom
/// export joins the shot whose camera file has its second, as Lightroom gives an export its original's capture time.
/// Files an edit app wrote are never the original, and a shot with no camera file is left out.
List<DarkroomShot> darkroomShots(Iterable<DarkroomFile> files) {
  final clusters = <String, List<DarkroomFile>>{};
  final looseExports = <DarkroomFile>[];
  for (final file in files) {
    final asset = file.asset;
    final stackId = asset is RemoteAsset ? asset.stackId : null;
    if (stackId != null) {
      (clusters['s:$stackId'] ??= []).add(file);
    } else if (_isExport(file)) {
      looseExports.add(file);
    } else if (_isCameraFile(file)) {
      final key = shotKey(asset.name);
      (clusters[key == null ? 'f:${darkroomKeys(asset).first}' : 'n:$key'] ??= []).add(file);
    }
  }

  final clustersBySecond = <int, List<List<DarkroomFile>>>{};
  for (final cluster in clusters.values) {
    for (final second in cluster.where(_isCameraFile).map((file) => _second(file.takenAt)).toSet()) {
      (clustersBySecond[second] ??= []).add(cluster);
    }
  }
  for (final export in looseExports) {
    final candidates = clustersBySecond[_second(export.takenAt)] ?? const [];
    final cluster =
        candidates.firstWhereOrNull((cluster) => cluster.any((file) => isRawName(file.asset.name))) ??
        candidates.firstOrNull;
    cluster?.add(export);
  }

  return [for (final cluster in clusters.values) ?_shotOf(cluster)].sorted(_byTakenAt);
}

int _byTakenAt(DarkroomShot a, DarkroomShot b) {
  final byTime = a.takenAt.compareTo(b.takenAt);
  return byTime != 0 ? byTime : a.id.compareTo(b.id);
}

DarkroomShot? _shotOf(List<DarkroomFile> files) {
  final originals = files.where(_isCameraFile).toList();
  final original =
      originals.firstWhereOrNull((file) => isRawName(file.asset.name)) ??
      originals.firstWhereOrNull((file) => file.software != null) ??
      originals.firstOrNull;
  if (original == null) {
    return null;
  }

  final exports = files.where(_isExport).sortedBy((file) => file.savedAt ?? file.takenAt);
  return DarkroomShot(
    original: original,
    newestExport: exports.lastOrNull,
    files: List.unmodifiable(files),
    keys: {for (final file in files) ...darkroomKeys(file.asset)},
  );
}

/// [shots], in the order taken, split wherever [darkroomGroupGap] or more passes between two of them.
List<DarkroomGroup> darkroomGroups(List<DarkroomShot> shots) {
  final groups = <DarkroomGroup>[];
  var current = <DarkroomShot>[];
  for (final shot in shots) {
    if (current.isNotEmpty && shot.takenAt.difference(current.last.takenAt) >= darkroomGroupGap) {
      groups.add(DarkroomGroup(current));
      current = [];
    }
    current.add(shot);
  }
  if (current.isNotEmpty) {
    groups.add(DarkroomGroup(current));
  }
  return groups;
}

/// What the tile says of a shot's original: nothing for a RAW, otherwise its format, such as JPG.
String? darkroomKindLabel(DarkroomShot shot) {
  final kind = photoKind(
    shot.original.asset.name,
    isVideo: false,
    isMotionPhoto: false,
    isEdited: false,
    isLightroomExport: false,
  );
  return kind.format == PhotoFormat.raw ? null : kind.formatName;
}

bool isShotIn(DarkroomShot shot, Set<String> members) => shot.keys.any(members.contains);

GroupMark groupMark(DarkroomGroup group, Set<String> members) {
  final kept = group.shots.where((shot) => isShotIn(shot, members)).length;
  return kept == 0
      ? GroupMark.none
      : kept == group.shots.length
      ? GroupMark.all
      : GroupMark.some;
}

/// [members] with [shot] put back, or left out when it was in.
Set<String> toggleShot(Set<String> members, DarkroomShot shot) =>
    isShotIn(shot, members) ? members.difference(shot.keys) : members.union(shot.keys);

/// [members] after a tap on [group]'s toggle: every shot in, unless every shot already was, which leaves it all out.
Set<String> toggleGroup(Set<String> members, DarkroomGroup group) {
  final keys = {for (final shot in group.shots) ...shot.keys};
  return groupMark(group, members) == GroupMark.all ? members.difference(keys) : members.union(keys);
}

/// The automatic name of a shoot made of [included] groups: their places and their days, the year added when it is not
/// the one of [now].
String shootName(List<DarkroomGroup> included, {required DateTime now}) {
  if (included.isEmpty) {
    return emptyShootName;
  }

  final places = included.map((group) => group.place).nonNulls.toSet().toList();
  final placeText = switch (places) {
    [] => null,
    [final only] => only,
    [final first, final second] => '$first & $second',
    [final first, final second, ...final rest] => '$first, $second +${rest.length}',
  };

  final days = included.expand((group) => [group.start, group.end]).map((time) => time.toLocal()).toList();
  final first = days.reduce((a, b) => a.isBefore(b) ? a : b);
  final last = days.reduce((a, b) => a.isAfter(b) ? a : b);
  final dateText = _dayRange(first, last, now: now.toLocal());

  return placeText == null ? dateText : '$placeText · $dateText';
}

const _weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const _months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

String _dayRange(DateTime first, DateTime last, {required DateTime now}) {
  String year(DateTime day) => day.year == now.year ? '' : ' ${day.year}';
  String dayMonth(DateTime day) => '${day.day} ${_months[day.month - 1]}';

  if (first.year == last.year && first.month == last.month && first.day == last.day) {
    return '${_weekdays[first.weekday - 1]} ${dayMonth(first)}${year(first)}';
  }
  if (first.year != last.year) {
    return '${dayMonth(first)} ${first.year}–${dayMonth(last)} ${last.year}';
  }
  final start = first.month == last.month ? '${first.day}' : dayMonth(first);
  return '$start–${dayMonth(last)}${year(last)}';
}

/// What the send button offers for the [chosen] shots, given the keys of the shots already sent.
sealed class SendOffer {
  const SendOffer();
}

/// No shot is in the shoot.
class NothingToSend extends SendOffer {
  const NothingToSend();
}

/// Some shots have not gone to Lightroom: [isNew] once others of the shoot have.
class SendFresh extends SendOffer {
  final List<DarkroomShot> shots;
  final bool isNew;
  final int downloads;
  final int bytes;

  const SendFresh(this.shots, {required this.isNew, required this.downloads, required this.bytes});
}

/// Every shot in the shoot is already in Lightroom.
class AllSent extends SendOffer {
  final int count;

  const AllSent(this.count);
}

SendOffer sendOffer(List<DarkroomShot> chosen, Set<String> sentKeys) {
  if (chosen.isEmpty) {
    return const NothingToSend();
  }

  final fresh = chosen.where((shot) => !isShotIn(shot, sentKeys)).toList();
  if (fresh.isEmpty) {
    return AllSent(chosen.length);
  }
  return SendFresh(
    fresh,
    isNew: fresh.length < chosen.length,
    downloads: fresh.where((shot) => !shot.original.asset.hasLocal).length,
    bytes: fresh.map((shot) => shot.original.fileSize ?? 0).sum,
  );
}
