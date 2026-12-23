import 'dart:async';

import 'package:auto_route/auto_route.dart';
import 'package:collection/collection.dart';
import 'package:flutter/material.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/presentation/actions/action.dart';
import 'package:immich_mobile/routing/router.dart';

class OpenDarkroomAction extends AssetActionBuilder {
  const OpenDarkroomAction({required super.source});

  @override
  ActionItem? create(BuildContext context, WidgetRef ref) {
    final asset = ref.watch(assetsActionProvider(source)).singleOrNull;
    if (asset == null || !asset.isImage) {
      return null;
    }

    return .new(
      icon: Icons.photo_library_outlined,
      label: 'Darkroom',
      onAction: () => unawaited(context.pushRoute(DarkroomRoute(asset: asset))),
    );
  }
}
