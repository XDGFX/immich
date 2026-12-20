import 'package:collection/collection.dart';
import 'package:immich_mobile/domain/utils/lightroom_target.dart';
import 'package:immich_mobile/domain/utils/photo_name.dart';

/// One server asset of a Pixel RAW+JPEG shot, with the stack it is in now.
typedef ShotMember = ({
  String id,
  String name,
  String ownerId,
  bool isTrashed,
  String? stackId,
  String? stackPrimaryId,
});

/// Whether [name] is one of the camera's own files of the shot [key]; Lightroom's exports share the key but are not.
bool isShotFile(String name, String key) => shotKey(name) == key && !classifyPhotoName(name).isLightroomExport;

/// The ids to send to the server's stack create, top photo first, or null when there is nothing to stack.
List<String>? shotStackAssetIds(ShotMember uploaded, List<ShotMember> partners) {
  final members = [uploaded, ...partners];
  final stackIds = members.map((member) => member.stackId).toSet();
  if (stackIds.length == 1 && stackIds.single != null) {
    return null;
  }

  // The server merges every stack whose top photo is in the list, and makes the first id the new top photo.
  final stackTops = members.map((member) => member.stackPrimaryId).nonNulls;
  final top = stackTops.firstOrNull ?? (members.firstWhereOrNull((member) => !isRawName(member.name)) ?? uploaded).id;
  return {top, ...stackTops, ...members.map((member) => member.id)}.toList();
}
