import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/locked_view.model.dart';

/// How the locked folder is being browsed, kept until the app is closed.
final lockedViewProvider = StateProvider<LockedView>((_) => const LockedView());
