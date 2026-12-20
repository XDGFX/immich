import 'package:collection/collection.dart';
import 'package:immich_mobile/domain/utils/lightroom_target.dart';
import 'package:immich_mobile/domain/utils/photo_name.dart';

/// One server asset of a Pixel RAW+JPEG shot, with the stack it is in now.
typedef ShotMember = ({
  String id,
  String name,
  String ownerId,
  String checksum,
  DateTime takenAt,
  bool isFavorite,
  bool isTrashed,
  String? stackId,
  String? stackPrimaryId,
});

/// The stack to create for a shot with Lightroom exports, and the exports that lose their heart as they go under.
typedef ExportStack = ({List<String> ids, List<String> unheart});

/// Whether [name] is one of the camera's own files of the shot [key]; Lightroom's exports share the key but are not.
bool isShotFile(String name, String key) => shotKey(name) == key && !classifyPhotoName(name).isLightroomExport;

bool _isOneStack(List<ShotMember> members) {
  final stackIds = members.map((member) => member.stackId).toSet();
  return stackIds.length == 1 && stackIds.single != null;
}

// The server merges every stack whose top photo is in the list, and makes the first id the new top photo.
List<String> _stackIds(String top, List<ShotMember> members) =>
    {top, ...members.map((member) => member.stackPrimaryId).nonNulls, ...members.map((member) => member.id)}.toList();

/// The ids to send to the server's stack create, top photo first, or null when there is nothing to stack.
List<String>? shotStackAssetIds(ShotMember uploaded, List<ShotMember> partners) {
  final members = [uploaded, ...partners];
  if (_isOneStack(members)) {
    return null;
  }

  final stackTop = members.map((member) => member.stackPrimaryId).nonNulls.firstOrNull;
  final top = stackTop ?? (members.firstWhereOrNull((member) => !isRawName(member.name)) ?? uploaded).id;
  return _stackIds(top, members);
}

/// The stack for [members] with the newest Lightroom export on top, or null when they are already one stack.
///
/// [savedTimes] holds when Lightroom saved each export, by checksum; a member without one is a camera file.
ExportStack? exportStack(List<ShotMember> members, Map<String, DateTime> savedTimes) {
  final exports = members
      .where((member) => savedTimes.containsKey(member.checksum))
      .sortedByCompare((member) => savedTimes[member.checksum]!, (a, b) => b.compareTo(a));
  if (exports.isEmpty || _isOneStack(members)) {
    return null;
  }

  return (
    ids: _stackIds(exports.first.id, members),
    unheart: [
      for (final older in exports.skip(1))
        if (older.isFavorite) older.id,
    ],
  );
}
