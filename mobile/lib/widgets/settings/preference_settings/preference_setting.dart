import 'package:flutter/material.dart';
import 'package:immich_mobile/presentation/widgets/settings/personal_settings.widget.dart';
import 'package:immich_mobile/widgets/settings/preference_settings/haptic_setting.dart';
import 'package:immich_mobile/widgets/settings/preference_settings/share_setting.dart';
import 'package:immich_mobile/widgets/settings/preference_settings/theme_setting.dart';
import 'package:immich_ui/immich_ui.dart';

class PreferenceSetting extends StatelessWidget {
  const PreferenceSetting({super.key});

  @override
  Widget build(BuildContext context) {
    const preferenceSettings = [
      ThemeSetting(),
      HapticSetting(),
      ShareSetting(),
      PersonalSettingGroup(.lockedFolder, title: 'Locked folder', icon: Icons.lock_outline_rounded),
      PersonalSettingGroup(.people, title: 'People', icon: Icons.people_outline_rounded),
    ];

    return const SettingsSubPageScaffold(settings: preferenceSettings, showDivider: true);
  }
}
