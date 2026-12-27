import 'package:flutter/material.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/person.model.dart';
import 'package:immich_mobile/domain/models/personal_setting.model.dart';
import 'package:immich_mobile/domain/services/timeline.service.dart';
import 'package:immich_mobile/presentation/actions/action.dart';
import 'package:immich_mobile/presentation/actions/delete_whole_shot.action.dart';
import 'package:immich_mobile/presentation/actions/edit_asset.action.dart';
import 'package:immich_mobile/presentation/actions/edit_in_lightroom.action.dart';
import 'package:immich_mobile/presentation/actions/lock_from_phone.action.dart';
import 'package:immich_mobile/presentation/actions/make_top_photo.action.dart';
import 'package:immich_mobile/presentation/actions/open_darkroom.action.dart';
import 'package:immich_mobile/presentation/actions/rotate.action.dart';
import 'package:immich_mobile/presentation/actions/set_feature_photo.action.dart';
import 'package:immich_mobile/providers/infrastructure/current_person.provider.dart';
import 'package:immich_mobile/providers/infrastructure/personal_settings.provider.dart';
import 'package:immich_mobile/providers/infrastructure/timeline.provider.dart';
import 'package:immich_mobile/providers/routes.provider.dart';
import 'package:immich_ui/immich_ui.dart';

/// The action in the Edit slot of the viewer's bottom bar: Lightroom's, or stock Immich's own editor.
ActionBuilder viewerEditSlotAction(PersonalSettings settings) =>
    settings[.editInLightroom] ? const EditInLightroomAction(source: .viewer) : const EditAssetAction(source: .viewer);

const viewerRotateActions = <ActionBuilder>[
  RotateAction(source: .viewer, clockwise: false),
  RotateAction(source: .viewer, clockwise: true),
];

/// The personal build's overflow entries, listed apart from the stock ones in action_button.utils.dart.
List<ActionBuilder> viewerMenuExtraActions(PersonalSettings settings, {Person? currentPerson}) => [
  ...viewerRotateActions,
  if (settings[.editInLightroom]) const EditAssetAction(source: .viewer),
  if (settings[.darkroom]) const OpenDarkroomAction(source: .viewer),
  const MakeTopPhotoAction(source: .viewer),
  if (currentPerson != null) SetFeaturePhotoAction(source: .viewer, personId: currentPerson.id),
  const DeleteWholeShotAction(source: .viewer),
  const LockFromPhoneAction(source: .viewer),
];

/// Takes the menu button's context and ref, not an entry's: an action may still use them after the menu has closed.
List<Widget> viewerMenuExtras(BuildContext context, WidgetRef ref) {
  final isInLockedView = ref.watch(inLockedViewProvider);
  final isInTrash = ref.watch(timelineServiceProvider).origin == TimelineOrigin.trash;
  if (isInTrash) {
    return const [];
  }

  final actions = isInLockedView
      ? viewerRotateActions
      : viewerMenuExtraActions(ref.watch(personalSettingsProvider), currentPerson: ref.watch(currentPersonProvider));
  List<Widget> group(Iterable<ActionBuilder> actions) => [
    for (final item in actions.map((action) => action.create(context, ref)).nonNulls)
      ImmichMenuItem(icon: item.icon, label: item.label, onPressed: item.onAction),
  ];
  final items = group(actions.where((action) => action is! DeleteWholeShotAction));
  final destructive = group(actions.whereType<DeleteWholeShotAction>());

  return [
    if (items.isNotEmpty) ...[const Divider(height: 1), ...items],
    if (destructive.isNotEmpty) ...[
      const Divider(height: 1),
      ImmichColorOverride(
        color: Theme.of(context).colorScheme.error,
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: destructive),
      ),
    ],
  ];
}
