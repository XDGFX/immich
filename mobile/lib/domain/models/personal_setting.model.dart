import 'package:collection/collection.dart';

/// A behaviour of the personal build that a user might reasonably not want, so it can be switched off.
///
/// Every one is on until switched off.
enum PersonalSetting {
  editInLightroom,
  darkroom,
  starLightroomExports,
  stackLightroomExports,
  exportsAtShotTime,
  cueArrivingExports,
  playMotionPhotosOnOpen,
  stackStripLabels,
  viewerPhotoKind,
  timesWhereTaken,
  stackRawWithJpg,
  fineScrubbing,
  recencyScrubber,
  jumpToMonth,
  storeThumbnails,
  lockedFolderTakesPhoneCopies,
  returnToLockedFolder,
  surfaceGrain,
  birthdaysFromContacts,
  memoryNotifications;

  /// The row's key in the settings table. Upstream's keys are bare enum names, which cannot hold a dot.
  String get storageKey => 'personal.$name';

  static PersonalSetting? fromStorageKey(String key) => values.firstWhereOrNull((setting) => setting.storageKey == key);
}

/// Which [PersonalSetting]s are on.
class PersonalSettings {
  final Set<PersonalSetting> _off;

  const PersonalSettings() : _off = const {};

  PersonalSettings.off(Iterable<PersonalSetting> off) : _off = Set.unmodifiable(off);

  bool operator [](PersonalSetting setting) => !_off.contains(setting);

  PersonalSettings withValue(PersonalSetting setting, bool isOn) =>
      .off(isOn ? _off.difference({setting}) : {..._off, setting});

  @override
  bool operator ==(Object other) => other is PersonalSettings && const SetEquality().equals(_off, other._off);

  @override
  int get hashCode => const SetEquality().hash(_off);
}
