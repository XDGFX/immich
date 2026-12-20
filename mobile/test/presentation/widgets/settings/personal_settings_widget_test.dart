import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/personal_setting.model.dart';
import 'package:immich_mobile/presentation/widgets/settings/personal_settings.widget.dart';
import 'package:immich_mobile/providers/infrastructure/personal_settings.provider.dart';

void main() {
  testWidgets('each place shows a switch for each of its settings, showing whether it is on', (tester) async {
    final off = {PersonalSetting.returnToLockedFolder, PersonalSetting.surfaceGrain};

    for (final place in PersonalSettingPlace.values) {
      await tester.pumpWidget(
        ProviderScope(
          key: ValueKey(place),
          overrides: [personalSettingsProvider.overrideWithValue(.off(off))],
          child: MaterialApp(
            home: Scaffold(body: SingleChildScrollView(child: PersonalSettingSwitches(place))),
          ),
        ),
      );

      final shown = tester.widgetList<SwitchListTile>(find.byType(SwitchListTile)).toList();
      final expected = PersonalSetting.values.where((setting) => setting.place == place).toList();
      expect(shown.map((tile) => (tile.title! as Text).data), [for (final s in expected) s.title], reason: '$place');
      expect(shown.map((tile) => tile.value), [for (final s in expected) !off.contains(s)], reason: '$place');
    }
  });
}
