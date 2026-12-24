import 'package:immich_mobile/domain/utils/lock_move.dart';
import 'package:immich_mobile/providers/lock_move.provider.dart';

/// Holds every asset outside its trash, and locks unless told to fail.
class FakeLockedFolderServer implements LockedFolderServer {
  FakeLockedFolderServer({this.lockFails = false});

  final bool lockFails;
  final checked = <String>{};
  final locked = <String>[];

  @override
  Future<Map<String, ServerAnswer>> check(Set<String> remoteIds) async {
    checked.addAll(remoteIds);
    return {for (final id in remoteIds) id: ServerAnswer.holds};
  }

  @override
  Future<void> lock(List<String> remoteIds) async {
    if (lockFails) {
      throw Exception('lock refused');
    }
    locked.addAll(remoteIds);
  }
}
