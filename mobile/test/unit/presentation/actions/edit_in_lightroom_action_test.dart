import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/personal_setting.model.dart';
import 'package:immich_mobile/presentation/actions/action.dart';
import 'package:immich_mobile/presentation/actions/edit_in_lightroom.action.dart';
import 'package:immich_mobile/providers/infrastructure/personal_settings.provider.dart';

import '../../factories/remote_asset_factory.dart';
import '../presentation_context.dart';

void main() {
  late PresentationContext context;

  setUp(() async {
    context = await PresentationContext.create();
  });

  tearDown(() async {
    await context.dispose();
  });

  Future<ActionItem?> editInLightroom(WidgetTester tester, PersonalSettings settings) async {
    ActionItem? item;
    await tester.pumpTestWidget(
      context,
      Consumer(
        builder: (context, ref, _) {
          item = const EditInLightroomAction(source: .timeline).create(context, ref);
          return const SizedBox.shrink();
        },
      ),
      overrides: [
        ...context.selected({RemoteAssetFactory.create()}),
        personalSettingsProvider.overrideWithValue(settings),
      ],
    );
    return item;
  }

  testWidgets('a long press opens the darkroom', (tester) async {
    final item = await editInLightroom(tester, const PersonalSettings());

    expect(item!.onSecondaryAction, isNotNull);
  });

  testWidgets('with the darkroom switched off, a long press does nothing', (tester) async {
    final item = await editInLightroom(tester, PersonalSettings.off([.darkroom]));

    expect(item!.onSecondaryAction, isNull);
  });
}
