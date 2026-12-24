import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_hooks/flutter_hooks.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/personal_setting.model.dart';
import 'package:immich_mobile/providers/infrastructure/personal_settings.provider.dart';
import 'package:immich_ui/immich_ui.dart';

const kLightroomSettingsTitle = 'Lightroom';
const kLightroomSettingsSubtitle = 'Editing and exports';

/// Where in the settings a [PersonalSetting]'s switch sits, beside the stock settings it belongs with.
enum PersonalSettingPlace {
  lightroomPage,
  theme,
  lockedFolder,
  people,
  notifications,
  viewerVideos,
  viewerInfo,
  timeline,
  backup,
}

extension PersonalSettingText on PersonalSetting {
  PersonalSettingPlace get place => switch (this) {
    .editInLightroom ||
    .darkroom ||
    .starLightroomExports ||
    .stackLightroomExports ||
    .exportsAtShotTime ||
    .cueArrivingExports => .lightroomPage,
    .surfaceGrain => .theme,
    .lockedFolderTakesPhoneCopies || .returnToLockedFolder => .lockedFolder,
    .birthdaysFromContacts => .people,
    .memoryNotifications => .notifications,
    .playMotionPhotosOnOpen => .viewerVideos,
    .viewerPhotoKind || .timesWhereTaken || .stackStripLabels => .viewerInfo,
    .fineScrubbing || .recencyScrubber || .jumpToMonth || .storeThumbnails => .timeline,
    .stackRawWithJpg => .backup,
  };

  String get title => switch (this) {
    .editInLightroom => 'Edit in Lightroom',
    .darkroom => 'Darkroom',
    .starLightroomExports => 'Favourite new exports',
    .stackLightroomExports => 'Stack exports on their shot',
    .exportsAtShotTime => 'Date exports by their shot',
    .cueArrivingExports => 'Highlight new exports',
    .playMotionPhotosOnOpen => 'Auto play motion photos',
    .viewerPhotoKind => 'File type in top bar',
    .timesWhereTaken => 'Local time where taken',
    .stackStripLabels => 'Label stack thumbnails',
    .stackRawWithJpg => 'Stack RAW and JPG',
    .fineScrubbing => 'Fine scrubbing',
    .recencyScrubber => 'Recent-first scrubber',
    .jumpToMonth => 'Jump to date button',
    .storeThumbnails => 'Keep thumbnails on this phone',
    .lockedFolderTakesPhoneCopies => 'Lock phone-only photos',
    .returnToLockedFolder => 'Return to locked folder',
    .surfaceGrain => 'Grain on surfaces',
    .birthdaysFromContacts => 'Birthdays from contacts',
    .memoryNotifications => 'Memories',
  };

  String get description => switch (this) {
    .editInLightroom => 'Edit opens the RAW in Lightroom',
    .darkroom => 'Hold Edit in LR to send a whole shoot to Lightroom',
    .starLightroomExports => 'Each export is favourited once, when it first appears',
    .stackLightroomExports => "Once backed up, the newest export tops its shot's stack",
    .exportsAtShotTime => "Day and time zone follow the shot, not where you exported it",
    .cueArrivingExports => 'Exports made while you were away get a chip',
    .playMotionPhotosOnOpen => 'Plays once, muted',
    .viewerPhotoKind => 'RAW, JPG, edited, night…',
    .timesWhereTaken => "Off shows the phone's time zone",
    .stackStripLabels => 'RAW, JPG or EDIT',
    .stackRawWithJpg => 'One tile before upload, stacked on upload rather than overnight',
    .fineScrubbing => 'Drag inwards to scrub slower',
    .recencyScrubber => 'Recent months get most of the track; drag inwards for months, then days',
    .jumpToMonth => 'Calendar in the top bar',
    .storeThumbnails => 'About 1 GB, fetched while charging on Wi-Fi',
    .lockedFolderTakesPhoneCopies => 'Uploads first, then deletes the phone copy',
    .returnToLockedFolder => 'Asks to unlock again after you leave the app',
    .surfaceGrain => 'Faint texture on bars, cards, chips and menus',
    .birthdaysFromContacts => "Link a person to a phone contact and follow its birthday",
    .memoryNotifications => 'At most one a day, in the morning, for a new memory worth opening',
  };
}

/// The switches of every [PersonalSetting] in [place], to sit among the stock settings there.
class PersonalSettingSwitches extends StatelessWidget {
  final PersonalSettingPlace place;

  const PersonalSettingSwitches(this.place, {super.key});

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.start,
    children: [
      for (final setting in PersonalSetting.values)
        if (setting.place == place) _PersonalSettingSwitch(key: ValueKey(setting), setting: setting),
    ],
  );
}

/// [PersonalSettingSwitches] under a heading of their own.
class PersonalSettingGroup extends StatelessWidget {
  final PersonalSettingPlace place;
  final String title;
  final IconData icon;

  const PersonalSettingGroup(this.place, {super.key, required this.title, required this.icon});

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.start,
    children: [
      SettingGroupTitle(title: title, icon: icon),
      PersonalSettingSwitches(place),
    ],
  );
}

class LightroomSettings extends StatelessWidget {
  const LightroomSettings({super.key});

  @override
  Widget build(BuildContext context) =>
      const SettingsSubPageScaffold(settings: [PersonalSettingSwitches(.lightroomPage)]);
}

class _PersonalSettingSwitch extends HookConsumerWidget {
  final PersonalSetting setting;

  const _PersonalSettingSwitch({super.key, required this.setting});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final isOn = useState(ref.read(personalSettingProvider(setting)));

    useValueChanged<bool, void>(isOn.value, (_, _) {
      unawaited(ref.read(personalSettingsRepositoryProvider)?.write(setting, isOn.value));
    });

    return SettingsSwitchListTile(valueNotifier: isOn, title: setting.title, subtitle: setting.description);
  }
}
