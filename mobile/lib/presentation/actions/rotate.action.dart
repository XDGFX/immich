import 'dart:async';

import 'package:flutter/material.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/constants/enums.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/generated/translations.g.dart';
import 'package:immich_mobile/presentation/actions/action.dart';
import 'package:immich_mobile/providers/asset_viewer/asset_turn.provider.dart';
import 'package:immich_mobile/providers/infrastructure/asset.provider.dart';
import 'package:immich_mobile/providers/infrastructure/toast.provider.dart';
import 'package:immich_mobile/utils/error_handler.dart';

final _stateProvider = Provider.family.autoDispose<RemoteAsset?, ActionSource>((ref, source) {
  final assets = ref.watch(ownedAssetsActionProvider(source));
  return assets.where((asset) => asset.isRotatable).singleOrNull;
}, dependencies: [ownedAssetsActionProvider]);

/// Turns the photo or video by 90 degrees in its own file, without making a copy.
class RotateAction extends AssetActionBuilder {
  final bool clockwise;

  const RotateAction({required super.source, required this.clockwise});

  @override
  ActionItem? create(BuildContext context, WidgetRef ref) {
    if (!ref.watch(_stateProvider(source).select((asset) => asset != null))) {
      return null;
    }

    return .new(
      icon: clockwise ? Icons.rotate_right_rounded : Icons.rotate_left_rounded,
      label: clockwise ? context.t.rotate_right : context.t.rotate_left,
      onAction: () => _rotate(context, ref),
    );
  }

  Future<void> _rotate(BuildContext context, WidgetRef ref) async {
    final asset = ref.read(_stateProvider(source));
    final turns = ref.read(assetTurnProvider.notifier);
    if (asset == null || ref.read(assetTurnProvider) != null) {
      return;
    }

    final toastService = ref.read(toastServiceProvider);
    final phoneCopyUnchanged = context.t.rotated_except_phone_copy;
    final isSaved = Completer<bool>();
    try {
      final result = await ref
          .read(assetServiceProvider)
          .rotate(
            asset,
            clockwise: clockwise,
            onStart: () =>
                unawaited(turns.start(AssetTurn(assetId: asset.id, clockwise: clockwise, isSaved: isSaved.future))),
          );
      isSaved.complete(result != .refused);
      if (result == .phoneCopyUnchanged) {
        toastService.error(phoneCopyUnchanged);
      }
    } catch (error, stack) {
      if (!isSaved.isCompleted) {
        isSaved.complete(false);
      }
      handleError(error, stack: stack, description: 'Failed to rotate the asset');
    }
  }
}
