import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/personal_setting.model.dart';
import 'package:immich_mobile/providers/infrastructure/asset.provider.dart';
import 'package:immich_mobile/providers/infrastructure/db.provider.dart';
import 'package:immich_mobile/providers/infrastructure/personal_settings.provider.dart';
import 'package:immich_mobile/providers/infrastructure/timeline.provider.dart';

class StackChildrenNotifier extends AutoDisposeFamilyAsyncNotifier<List<BaseAsset>, BaseAsset> {
  @override
  Future<List<BaseAsset>> build(BaseAsset asset) async {
    if (asset is RemoteAsset && asset.stackId != null) {
      return ref.watch(assetServiceProvider).getStack(asset);
    }

    ref.watch(personalSettingProvider(PersonalSetting.stackRawWithJpg));
    ref.watch(personalSettingProvider(PersonalSetting.stackLightroomExports));
    final timelineRepository = ref.watch(driftProvider).timelineRepository;
    final userIds = await ref.watch(timelineUsersProvider.future);
    return timelineRepository.phoneShotStack(userIds, asset);
  }
}

final stackChildrenNotifier = AsyncNotifierProvider.autoDispose
    .family<StackChildrenNotifier, List<BaseAsset>, BaseAsset>(StackChildrenNotifier.new);

/// When Lightroom saved each of [BaseAsset] and the files of its stack that its phone copy says Lightroom exported.
final lightroomExportTimesProvider = FutureProvider.autoDispose.family<Map<BaseAsset, DateTime>, BaseAsset>((
  ref,
  asset,
) async {
  final stack = await ref.watch(stackChildrenNotifier(asset).future);
  return ref.watch(driftProvider).timelineRepository.lightroomSavedTimes([asset, ...stack]);
});
