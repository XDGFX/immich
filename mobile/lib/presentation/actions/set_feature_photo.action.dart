import 'package:collection/collection.dart';
import 'package:flutter/material.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/constants/enums.dart';
import 'package:immich_mobile/data/store.dart';
import 'package:immich_mobile/generated/translations.g.dart';
import 'package:immich_mobile/presentation/actions/action.dart';
import 'package:immich_mobile/providers/infrastructure/toast.provider.dart';
import 'package:immich_mobile/utils/error_handler.dart';

final _stateProvider = Provider.family.autoDispose<String?, ActionSource>((ref, source) {
  final assets = ref.watch(assetsActionProvider(source));
  return assets.remote().map((asset) => asset.id).singleOrNull;
}, dependencies: [assetsActionProvider]);

class SetFeaturePhotoAction extends AssetActionBuilder {
  final String personId;

  const SetFeaturePhotoAction({required super.source, required this.personId});

  @override
  ActionItem? create(BuildContext context, WidgetRef ref) {
    final assetId = ref.watch(_stateProvider(source));
    if (assetId == null) {
      return null;
    }

    return .new(
      icon: Icons.face_retouching_natural_outlined,
      label: context.t.set_as_featured_photo,
      onAction: () => _setFeaturePhoto(context, ref, assetId),
    );
  }

  Future<void> _setFeaturePhoto(BuildContext context, WidgetRef ref, String assetId) async {
    final message = context.t.feature_photo_updated;
    final people = ref.read(Store.people);
    final toastService = ref.read(toastServiceProvider);

    try {
      await people.updateFeaturePhoto(personId, assetId);
      toastService.success(message);
    } catch (error, stack) {
      handleError(error, stack: stack, description: "Failed to set the person's featured photo");
    }
  }
}
