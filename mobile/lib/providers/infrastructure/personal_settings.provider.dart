import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/personal_setting.model.dart';
import 'package:immich_mobile/infrastructure/repositories/personal_settings.repository.dart';

final personalSettingsRepositoryProvider = Provider<PersonalSettingsRepository?>(
  (_) => PersonalSettingsRepository.maybeInstance,
);

/// The personal build's settings, updated as they change.
final personalSettingsProvider = Provider<PersonalSettings>((ref) {
  final repository = ref.watch(personalSettingsRepositoryProvider);
  if (repository == null) {
    return const PersonalSettings();
  }

  final subscription = repository.watch().distinct().listen((settings) => ref.state = settings);
  ref.onDispose(subscription.cancel);
  return repository.snapshot;
});

/// Whether [setting] is on. A select rather than a provider of its own, so that overriding [personalSettingsProvider]
/// in any scope is enough.
ProviderListenable<bool> personalSettingProvider(PersonalSetting setting) =>
    personalSettingsProvider.select((settings) => settings[setting]);

/// The settings the main timeline's query reads, for the main timeline to be built afresh when one changes.
final ProviderListenable<(bool, bool, bool)> mainTimelineQuerySettings = personalSettingsProvider.select(
  (settings) => (
    settings[PersonalSetting.lightroomExportsInTimeline],
    settings[PersonalSetting.lightroomExportsAtShotTime],
    settings[PersonalSetting.phoneShotStacks],
  ),
);
