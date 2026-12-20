import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/locked_folder_place.model.dart';

/// Where the locked folder was when the app left the foreground from it, until the app comes back.
final leftLockedFolderAtProvider = StateProvider<LockedFolderPlace?>((ref) => null);
