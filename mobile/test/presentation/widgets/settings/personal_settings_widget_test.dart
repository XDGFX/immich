import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/personal_setting.model.dart';
import 'package:immich_mobile/presentation/widgets/settings/personal_settings.widget.dart';
import 'package:immich_mobile/providers/infrastructure/personal_settings.provider.dart';

void main() {
  Future<void> pumpPage(WidgetTester tester, PersonalSettings settings) => tester.pumpWidget(
    ProviderScope(
      overrides: [personalSettingsProvider.overrideWithValue(settings)],
      child: const MaterialApp(home: Scaffold(body: PersonalSettingsList())),
    ),
  );

  Future<SwitchListTile> tileOf(WidgetTester tester, PersonalSetting setting) async {
    final tile = find.widgetWithText(SwitchListTile, setting.title);
    await tester.scrollUntilVisible(tile, 100);
    return tester.widget<SwitchListTile>(tile);
  }

  testWidgets('the page has one switch for every setting, each showing whether it is on', (tester) async {
    final off = {PersonalSetting.stackActions, PersonalSetting.surfaceGrain};
    await pumpPage(tester, .off(off));

    expect(personalSettingGroups.expand((group) => group.settings), unorderedEquals(PersonalSetting.values));
    for (final setting in PersonalSetting.values) {
      expect((await tileOf(tester, setting)).value, !off.contains(setting), reason: setting.name);
    }
  });

  testWidgets('the arrival cue cannot be switched while exports are not shown at once', (tester) async {
    await pumpPage(tester, .off([.lightroomExportsInTimeline]));
    final cue = find.widgetWithText(SwitchListTile, PersonalSetting.cueArrivingExports.title);

    await tester.tap(cue);
    await tester.pump();

    expect(tester.widget<SwitchListTile>(cue).value, isTrue);
  });
}
