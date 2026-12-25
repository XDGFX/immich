import 'dart:async';

import 'package:auto_route/auto_route.dart';
import 'package:flutter/material.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/events.model.dart';
import 'package:immich_mobile/domain/models/locked_folder_place.model.dart';
import 'package:immich_mobile/domain/models/locked_view.model.dart';
import 'package:immich_mobile/domain/models/personal_setting.model.dart';
import 'package:immich_mobile/domain/models/timeline.model.dart';
import 'package:immich_mobile/domain/services/timeline.service.dart';
import 'package:immich_mobile/domain/utils/event_stream.dart';
import 'package:immich_mobile/generated/translations.g.dart';
import 'package:immich_mobile/presentation/widgets/asset_viewer/asset_viewer.page.dart';
import 'package:immich_mobile/presentation/widgets/bottom_sheet/locked_folder_bottom_sheet.widget.dart';
import 'package:immich_mobile/presentation/widgets/locked_folder/locked_view_bar.widget.dart';
import 'package:immich_mobile/presentation/widgets/timeline/timeline.widget.dart';
import 'package:immich_mobile/providers/asset_viewer/asset_viewer.provider.dart';
import 'package:immich_mobile/providers/auth.provider.dart';
import 'package:immich_mobile/providers/infrastructure/personal_settings.provider.dart';
import 'package:immich_mobile/providers/infrastructure/screen_privacy.provider.dart';
import 'package:immich_mobile/providers/infrastructure/timeline.provider.dart';
import 'package:immich_mobile/providers/locked_folder_place.provider.dart';
import 'package:immich_mobile/providers/locked_view.provider.dart';
import 'package:immich_mobile/providers/user.provider.dart';
import 'package:immich_mobile/routing/router.dart';
import 'package:immich_mobile/widgets/common/mesmerizing_sliver_app_bar.dart';

@RoutePage()
class LockedFolderPage extends ConsumerStatefulWidget {
  /// Where to open the folder, when it is opened again after the app left the foreground from it.
  final LockedFolderPlace? returnTo;

  const LockedFolderPage({super.key, this.returnTo});

  @override
  ConsumerState<LockedFolderPage> createState() => _LockedFolderPageState();
}

class _LockedFolderPageState extends ConsumerState<LockedFolderPage> with WidgetsBindingObserver {
  bool _showOverlay = false;
  late double _scrollOffset = widget.returnTo?.scrollOffset ?? 0;
  TimelineService? _timelineService;
  late final _screenPrivacy = ref.read(screenPrivacyProvider);

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _screenPrivacy.hold(this);
    final viewer = widget.returnTo?.viewer;
    if (viewer != null) {
      unawaited(_reopenViewer(viewer.index));
    }
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _screenPrivacy.release(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (!mounted) {
      return;
    }
    if (state == AppLifecycleState.paused) {
      _rememberPlace();
      unawaited(ref.read(authProvider.notifier).lockPinCode());
      unawaited(context.navigateTo(const TabShellRoute()));
      return;
    }
    setState(() {
      _showOverlay = state != AppLifecycleState.resumed;
    });
  }

  void _rememberPlace() {
    if (!ref.read(personalSettingProvider(PersonalSetting.returnToLockedFolder))) {
      return;
    }

    ({int index, String heroTag})? viewer;
    final routeNames = ref.read(appRouterProvider).stackData.map((route) => route.name).toList();
    final asset = ref.read(assetViewerProvider).currentAsset;
    if (asset != null && isOpenAbove(routeNames, lockedFolder: LockedFolderRoute.name, viewer: AssetViewerRoute.name)) {
      final index = _timelineService?.getIndex(asset.heroTag);
      viewer = index == null ? null : (index: index, heroTag: asset.heroTag);
    }
    ref.read(leftLockedFolderAtProvider.notifier).state = LockedFolderPlace(
      scrollOffset: _scrollOffset,
      viewer: viewer,
    );
  }

  Future<void> _reopenViewer(int index) async {
    await WidgetsBinding.instance.endOfFrame;
    final service = _timelineService;
    if (service == null) {
      return;
    }
    if (service.totalAssets <= index) {
      await EventStream.shared
          .where<TimelineReloadEvent>()
          .firstWhere((_) => service.totalAssets > index)
          .timeout(const Duration(seconds: 10), onTimeout: () => const TimelineReloadEvent());
    }

    final asset = await service.getAssetAsync(index);
    final reopenAt = widget.returnTo?.viewerIndexToReopen(asset?.heroTag);
    if (asset == null || reopenAt == null || !mounted) {
      return;
    }
    AssetViewer.setAsset(ref, asset);
    unawaited(context.pushRoute(AssetViewerRoute(initialIndex: reopenAt, timelineService: service)));
  }

  @override
  Widget build(BuildContext context) {
    final groupedByDate = ref.watch(lockedViewProvider.select((view) => view.group == LockedGroup.date));
    return ProviderScope(
      overrides: [
        timelineServiceProvider.overrideWith((ref) {
          final user = ref.watch(currentUserProvider);
          if (user == null) {
            throw Exception('User must be logged in to access locked folder');
          }

          final timelineService = ref
              .watch(timelineFactoryProvider)
              .lockedFolder(user.id, ref.watch(lockedViewProvider));
          ref.onDispose(timelineService.dispose);
          return _timelineService = timelineService;
        }),
      ],
      child: _showOverlay
          ? const SizedBox()
          : PopScope(
              onPopInvokedWithResult: (didPop, _) => didPop ? ref.read(authProvider.notifier).lockPinCode() : null,
              child: Timeline(
                appBar: MesmerizingSliverAppBar(
                  title: context.t.locked_folder,
                  actions: [
                    (
                      icon: Icons.folder_outlined,
                      tooltip: context.t.folders,
                      onPressed: () => context.pushRoute(LockedFoldersRoute()),
                    ),
                    (
                      icon: Icons.search_rounded,
                      tooltip: context.t.search_locked_folder,
                      onPressed: () => context.pushRoute(LockedSearchRoute()),
                    ),
                  ],
                ),
                topSliverWidget: const LockedViewBar(),
                bottomSheet: const LockedFolderBottomSheet(),
                groupBy: groupedByDate ? null : GroupAssetsBy.none,
                initialScrollOffset: _scrollOffset,
                onScrolled: (offset) => _scrollOffset = offset,
              ),
            ),
    );
  }
}
