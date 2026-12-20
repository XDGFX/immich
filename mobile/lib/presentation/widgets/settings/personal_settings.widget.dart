import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_hooks/flutter_hooks.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/personal_setting.model.dart';
import 'package:immich_mobile/providers/infrastructure/personal_settings.provider.dart';
import 'package:immich_mobile/utils/cold_start.dart';
import 'package:immich_ui/immich_ui.dart';

const kPersonalSettingsTitle = 'Personal';
const kPersonalSettingsSubtitle = 'Lightroom, stacks, locked folder and look';

typedef PersonalSettingGroup = ({String title, IconData icon, List<PersonalSetting> settings});

const List<PersonalSettingGroup> personalSettingGroups = [
  (
    title: 'Lightroom',
    icon: Icons.photo_filter_outlined,
    settings: [
      .editInLightroom,
      .starLightroomExports,
      .lightroomExportsInTimeline,
      .lightroomExportsAtShotTime,
      .cueArrivingExports,
    ],
  ),
  (
    title: 'Viewer and stacks',
    icon: Icons.burst_mode_outlined,
    settings: [
      .playMotionPhotosOnOpen,
      .viewerPhotoKind,
      .timesWhereTaken,
      .stackStripLabels,
      .stackActions,
      .stackRawWithJpg,
    ],
  ),
  (
    title: 'Timeline',
    icon: Icons.auto_awesome_mosaic_outlined,
    settings: [.fineScrubbing, .jumpToMonth, .openOnTimeline],
  ),
  (
    title: 'Locked folder',
    icon: Icons.lock_outline_rounded,
    settings: [.lockedFolderTakesPhoneCopies, .returnToLockedFolder],
  ),
  (title: 'Library', icon: Icons.photo_library_outlined, settings: [.placesFromOwnPhotos]),
  (title: 'Look', icon: Icons.palette_outlined, settings: [.surfaceGrain]),
];

extension PersonalSettingText on PersonalSetting {
  String get title => switch (this) {
    .editInLightroom => 'Edit in Lightroom',
    .starLightroomExports => 'Star Lightroom exports',
    .lightroomExportsInTimeline => 'Show exports in the timeline at once',
    .lightroomExportsAtShotTime => "Place exports at their shot's time",
    .cueArrivingExports => 'Show new edits arriving',
    .playMotionPhotosOnOpen => 'Play motion photos on open',
    .viewerPhotoKind => 'Show photo kind in viewer',
    .timesWhereTaken => 'Show times where photos were taken',
    .stackStripLabels => 'Stack strip labels',
    .stackActions => 'Stack actions',
    .stackRawWithJpg => 'Stack RAW and JPG',
    .fineScrubbing => 'Fine scrubbing',
    .jumpToMonth => 'Jump to month',
    .openOnTimeline => 'Open straight to the timeline',
    .lockedFolderTakesPhoneCopies => 'Upload and remove phone copies',
    .returnToLockedFolder => 'Return to the locked folder after unlocking',
    .placesFromOwnPhotos => 'Places from your own photos',
    .surfaceGrain => 'Grain texture',
  };

  String get description => switch (this) {
    .editInLightroom =>
      "The viewer's Edit button opens the shot's RAW in Lightroom, and Immich's editor moves to the menu.",
    .starLightroomExports =>
      'A photo Lightroom saved becomes a favourite once, when the app first finds it, whatever its name. A star '
          'taken off stays off. Off stops new stars; stars already given stay.',
    .lightroomExportsInTimeline =>
      'The AdobeLightroom album is in the timeline and hashed even when it is not backed up, and synced first on '
          'return to the app.',
    .lightroomExportsAtShotTime =>
      "An export only on the phone sits beside its originals and shows the shot's date and time.",
    .cueArrivingExports =>
      'An export made while away settles into the timeline, and a chip opens it. Needs exports shown at once.',
    .playMotionPhotosOnOpen => 'A motion photo plays its clip once, muted, when it comes on screen.',
    .viewerPhotoKind =>
      "The viewer's top bar says what the file is, such as RAW or JPG, with traits like edited or night, and its "
          'place in a stack.',
    .timesWhereTaken =>
      "The viewer shows the clock where a photo was taken, marked like GMT+8 when it is not the phone's zone. "
          "Off shows every time on the phone's clock.",
    .stackStripLabels => "Each thumbnail in the viewer's stack strip says RAW, JPG or EDIT.",
    .stackActions => "The viewer's menu offers Make top photo and Delete whole shot.",
    .stackRawWithJpg =>
      'A RAW+JPEG shot shows as one tile before it uploads, and is stacked on the server, the JPG on top, once both '
          'files are up. Off leaves them apart until the nightly stacking.',
    .fineScrubbing => 'Dragging the scrubber away from the edge slows it, with a gauge under the date.',
    .jumpToMonth => "A calendar button in the timeline's top bar goes straight to a year and month.",
    .openOnTimeline =>
      'At launch the splash stays until your photos are ready, for up to ${ColdStart.splashTimeout.inSeconds} s, '
          'and syncing waits for them. '
          'Off shows the loading screen and syncs at once. Takes effect at the next launch.',
    .lockedFolderTakesPhoneCopies =>
      'Move to locked folder takes phone-only files too, uploading them first, and moves phone copies to the '
          "phone's trash once locked.",
    .returnToLockedFolder =>
      'Leaving the app while in the locked folder asks to unlock it on return, then goes back to the same place '
          'and photo. Off leaves you outside it.',
    .placesFromOwnPhotos => 'The Places card centres on somewhere you have taken photos, picked afresh on each visit.',
    .surfaceGrain => 'The floating bars carry a faint grain.',
  };
}

/// The Personal page of the settings: one switch for each [PersonalSetting], in [personalSettingGroups].
class PersonalSettingsList extends ConsumerWidget {
  const PersonalSettingsList({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final exportsInTimeline = ref.watch(personalSettingProvider(PersonalSetting.lightroomExportsInTimeline));

    return SettingsSubPageScaffold(
      showDivider: true,
      settings: [
        for (final group in personalSettingGroups)
          Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              SettingGroupTitle(title: group.title, icon: group.icon),
              for (final setting in group.settings)
                _PersonalSettingSwitch(
                  key: ValueKey(setting),
                  setting: setting,
                  enabled: setting != PersonalSetting.cueArrivingExports || exportsInTimeline,
                ),
            ],
          ),
      ],
    );
  }
}

class _PersonalSettingSwitch extends HookConsumerWidget {
  final PersonalSetting setting;
  final bool enabled;

  const _PersonalSettingSwitch({super.key, required this.setting, required this.enabled});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final isOn = useState(ref.read(personalSettingProvider(setting)));

    useValueChanged<bool, void>(isOn.value, (_, _) {
      unawaited(ref.read(personalSettingsRepositoryProvider)?.write(setting, isOn.value));
    });

    return SettingsSwitchListTile(
      valueNotifier: isOn,
      title: setting.title,
      subtitle: setting.description,
      enabled: enabled,
    );
  }
}
