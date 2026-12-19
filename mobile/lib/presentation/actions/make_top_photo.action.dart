import 'package:collection/collection.dart';
import 'package:flutter/material.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/constants/enums.dart';
import 'package:immich_mobile/presentation/actions/action.dart';
import 'package:immich_mobile/providers/infrastructure/stack.provider.dart';
import 'package:immich_mobile/providers/infrastructure/toast.provider.dart';
import 'package:immich_mobile/utils/error_handler.dart';

typedef _State = ({String stackId, String assetId});

final _stateProvider = Provider.family.autoDispose<_State?, ActionSource>((ref, source) {
  final asset = ref.watch(ownedAssetsActionProvider(source)).singleOrNull;
  final stackId = asset?.stackId;
  if (asset == null || stackId == null) {
    return null;
  }

  final primaryAssetId = ref.watch(stackPrimaryAssetIdProvider(stackId)).valueOrNull;
  if (primaryAssetId == null || primaryAssetId == asset.id) {
    return null;
  }

  return (stackId: stackId, assetId: asset.id);
}, dependencies: [ownedAssetsActionProvider]);

class MakeTopPhotoAction extends AssetActionBuilder {
  const MakeTopPhotoAction({required super.source});

  @override
  ActionItem? create(BuildContext context, WidgetRef ref) {
    if (!ref.watch(_stateProvider(source).select((state) => state != null))) {
      return null;
    }

    return .new(icon: Icons.flip_to_front_outlined, label: 'Make top photo', onAction: () => _makeTop(ref));
  }

  Future<void> _makeTop(WidgetRef ref) async {
    final state = ref.read(_stateProvider(source));
    if (state == null) {
      return;
    }

    final repository = ref.read(stackRepositoryProvider);
    final toastService = ref.read(toastServiceProvider);

    try {
      await repository.setPrimaryAsset(state.stackId, state.assetId);
      toastService.success('This is now the top photo');
    } catch (error, stack) {
      handleError(error, stack: stack, description: 'Failed to change the top photo of the stack');
    }
  }
}
