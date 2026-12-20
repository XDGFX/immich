import 'package:flutter/material.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/personal_setting.model.dart';
import 'package:immich_mobile/domain/services/timeline.service.dart';
import 'package:immich_mobile/presentation/actions/action.dart';
import 'package:immich_mobile/presentation/actions/delete_whole_shot.action.dart';
import 'package:immich_mobile/presentation/actions/edit_asset.action.dart';
import 'package:immich_mobile/presentation/actions/edit_in_lightroom.action.dart';
import 'package:immich_mobile/presentation/actions/lock_from_phone.action.dart';
import 'package:immich_mobile/presentation/actions/make_top_photo.action.dart';
import 'package:immich_mobile/providers/infrastructure/personal_settings.provider.dart';
import 'package:immich_mobile/providers/infrastructure/timeline.provider.dart';
import 'package:immich_mobile/providers/routes.provider.dart';
import 'package:immich_ui/immich_ui.dart';

/// The action in the Edit slot of the viewer's bottom bar: Lightroom's, or stock Immich's own editor.
ActionBuilder viewerEditSlotAction(PersonalSettings settings) =>
    settings[.editInLightroom] ? const EditInLightroomAction(source: .viewer) : const EditAssetAction(source: .viewer);

/// The personal build's overflow entries, listed apart from the stock ones in action_button.utils.dart.
List<ActionBuilder> viewerMenuExtraActions(PersonalSettings settings) => [
  if (settings[.editInLightroom]) const EditAssetAction(source: .viewer),
  if (settings[.stackActions]) ...const [MakeTopPhotoAction(source: .viewer), DeleteWholeShotAction(source: .viewer)],
  const LockFromPhoneAction(source: .viewer),
];

/// Takes the menu button's context and ref, not an entry's: an action may still use them after the menu has closed.
List<Widget> viewerMenuExtras(BuildContext context, WidgetRef ref) {
  final isInLockedView = ref.watch(inLockedViewProvider);
  final isInTrash = ref.watch(timelineServiceProvider).origin == TimelineOrigin.trash;
  if (isInLockedView || isInTrash) {
    return const [];
  }

  final actions = viewerMenuExtraActions(ref.watch(personalSettingsProvider));
  final items = actions.map((action) => action.create(context, ref)).nonNulls.toList(growable: false);
  if (items.isEmpty) {
    return const [];
  }

  return [
    const Divider(height: 1),
    for (final item in items) ImmichMenuItem(icon: item.icon, label: item.label, onPressed: item.onAction),
  ];
}
