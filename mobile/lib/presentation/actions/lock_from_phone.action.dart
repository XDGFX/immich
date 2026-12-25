import 'package:flutter/material.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/constants/enums.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/personal_setting.model.dart';
import 'package:immich_mobile/domain/utils/lock_move.dart';
import 'package:immich_mobile/generated/translations.g.dart';
import 'package:immich_mobile/presentation/actions/action.dart';
import 'package:immich_mobile/providers/infrastructure/lock_targets.provider.dart';
import 'package:immich_mobile/providers/infrastructure/personal_settings.provider.dart';
import 'package:immich_mobile/providers/lock_move.provider.dart';
import 'package:immich_mobile/providers/user.provider.dart';
import 'package:immich_mobile/utils/error_handler.dart';

/// Whether "Move to locked folder" takes phone files too: it uploads a phone-only file first, and
/// removes each phone copy once the server has confirmed the lock.
bool lockedFolderTakesPhoneCopies(WidgetRef ref) =>
    ref.watch(personalSettingProvider(PersonalSetting.lockedFolderTakesPhoneCopies));

final _planProvider = Provider.family.autoDispose<List<LockMoveItem>, ActionSource>(
  (ref, source) => planLockMove(ref.watch(assetsActionProvider(source)), ref.watch(authUserProvider).id),
  dependencies: [assetsActionProvider],
);

/// The "Move to locked folder" entry when the selection has a phone copy to deal with, else null.
ActionItem? lockFromPhoneItem(BuildContext context, WidgetRef ref, ActionSource source) {
  if (!lockedFolderTakesPhoneCopies(ref)) {
    return null;
  }

  final touchesPhone = ref.watch(_planProvider(source).select((plan) => plan.any((item) => item.localId != null)));
  if (!touchesPhone) {
    return null;
  }

  return .new(
    icon: Icons.lock_rounded,
    label: context.t.move_to_locked_folder,
    onAction: () async {
      final selection = ref.read(assetsActionProvider(source)).toList(growable: false);
      final moves = ref.read(lockMoveProvider.notifier);
      final clearSelection = ref.read(clearSelectionProvider(source));
      try {
        moves.start(await ref.read(lockTargetsServiceProvider).withStacks(selection, ref.read(authUserProvider).id));
        clearSelection();
      } catch (error, stack) {
        handleError(error, stack: stack, description: 'Failed to start the move to the locked folder');
      }
    },
  );
}

/// Offers the move in the viewer's menu for a file seen from the phone's side, which has no "Add to" menu.
class LockFromPhoneAction extends AssetActionBuilder {
  const LockFromPhoneAction({required super.source});

  @override
  ActionItem? create(BuildContext context, WidgetRef ref) {
    final fromPhone = ref.watch(assetsActionProvider(source).select((assets) => assets.every((a) => a is LocalAsset)));
    return fromPhone ? lockFromPhoneItem(context, ref, source) : null;
  }
}
