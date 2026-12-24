import 'package:flutter_test/flutter_test.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/personal_setting.model.dart';
import 'package:immich_mobile/domain/models/settings_key.dart';
import 'package:immich_mobile/infrastructure/repositories/personal_settings.repository.dart';
import 'package:immich_mobile/infrastructure/repositories/settings.repository.dart';
import 'package:immich_mobile/providers/infrastructure/personal_settings.provider.dart';

import '../repository_context.dart';

void main() {
  late MediumRepositoryContext ctx;

  setUp(() {
    ctx = MediumRepositoryContext();
  });

  tearDown(() async {
    PersonalSettingsRepository.reset();
    await ctx.dispose();
  });

  Future<Set<String>> storedKeys() async => {
    for (final row in await ctx.db.select(ctx.db.settingsEntity).get()) row.key,
  };

  test('every setting is on in a new install, and where the database was never opened', () async {
    expect(PersonalSetting.values.where((setting) => !PersonalSettingsRepository.current[setting]), isEmpty);

    final sut = await PersonalSettingsRepository.ensureInitialized(ctx.db);

    expect(PersonalSetting.values.where((setting) => !sut.snapshot[setting]), isEmpty);
  });

  test('a setting switched off is kept for the next start, and switching it on removes its row', () async {
    final sut = await PersonalSettingsRepository.ensureInitialized(ctx.db);
    await sut.write(.surfaceGrain, false);
    PersonalSettingsRepository.reset();

    final restarted = await PersonalSettingsRepository.ensureInitialized(ctx.db);
    expect(PersonalSetting.values.where((setting) => !restarted.snapshot[setting]), [PersonalSetting.surfaceGrain]);

    await restarted.write(.surfaceGrain, true);
    expect(await storedKeys(), isEmpty);
  });

  test('upstream settings in the same table neither read as personal ones nor lose their own values', () async {
    final settings = await SettingsRepository.ensureInitialized(ctx.db);
    addTearDown(SettingsRepository.reset);
    await settings.write(SettingsKey.viewerLoopVideo, false);
    final sut = await PersonalSettingsRepository.ensureInitialized(ctx.db);

    await sut.write(.surfaceGrain, false);
    await settings.refresh();

    expect(PersonalSetting.values.where((setting) => !sut.snapshot[setting]), [PersonalSetting.surfaceGrain]);
    expect(settings.appConfig.viewer.loopVideo, isFalse);
    expect(
      {
        for (final key in SettingsKey.values) key.name,
      }.intersection({for (final setting in PersonalSetting.values) setting.storageKey}),
      isEmpty,
    );
  });

  test('the provider follows a setting switched off and on', () async {
    final sut = await PersonalSettingsRepository.ensureInitialized(ctx.db);
    final container = ProviderContainer();
    addTearDown(container.dispose);
    final seen = <bool>[];
    container.listen(personalSettingProvider(PersonalSetting.surfaceGrain), (_, isOn) => seen.add(isOn));

    await sut.write(.surfaceGrain, false);
    await pumpEventQueue();
    await sut.write(.surfaceGrain, true);
    await pumpEventQueue();

    expect(seen, [false, true]);
  });
}
