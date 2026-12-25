import 'dart:async';

import 'package:auto_route/auto_route.dart';
import 'package:flutter/material.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/constants/constants.dart';
import 'package:immich_mobile/domain/models/events.model.dart';
import 'package:immich_mobile/domain/utils/event_stream.dart';
import 'package:immich_mobile/extensions/build_context_extensions.dart';
import 'package:immich_mobile/generated/translations.g.dart';
import 'package:immich_mobile/presentation/pages/search/paginated_search.provider.dart';
import 'package:immich_mobile/presentation/widgets/backup/backup_badge.widget.dart';
import 'package:immich_mobile/presentation/widgets/export_arrival/export_arrival.widget.dart';
import 'package:immich_mobile/presentation/widgets/navigation/floating_tab_bar.widget.dart';
import 'package:immich_mobile/presentation/widgets/surface/surface_style.dart';
import 'package:immich_mobile/providers/haptic_feedback.provider.dart';
import 'package:immich_mobile/providers/infrastructure/album.provider.dart';
import 'package:immich_mobile/providers/infrastructure/memory.provider.dart';
import 'package:immich_mobile/providers/infrastructure/readonly_mode.provider.dart';
import 'package:immich_mobile/providers/infrastructure/thumbnail_store.provider.dart';
import 'package:immich_mobile/providers/search/search_input_focus.provider.dart';
import 'package:immich_mobile/providers/tab.provider.dart';
import 'package:immich_mobile/routing/router.dart';

class TabDestination {
  final PageRouteInfo route;
  final String Function(Translations t) label;
  final IconData icon;
  final IconData selectedIcon;
  final bool enabledInReadonlyMode;
  final bool showsBackup;

  const TabDestination({
    required this.route,
    required this.label,
    required this.icon,
    required this.selectedIcon,
    this.enabledInReadonlyMode = false,
    this.showsBackup = false,
  });
}

// Search stays last, where the floating bar draws it as an icon.
// In tab index order: kPhotoTabIndex, kLibraryTabIndex, kSearchTabIndex and TabEnum follow it.
final List<TabDestination> kTabs = [
  TabDestination(
    route: const MainTimelineRoute(),
    label: (t) => t.photos,
    icon: Icons.photo_library_outlined,
    selectedIcon: Icons.photo_library,
    enabledInReadonlyMode: true,
  ),
  TabDestination(
    route: const LibraryRoute(),
    label: (t) => t.library$,
    icon: Icons.space_dashboard_outlined,
    selectedIcon: Icons.space_dashboard_rounded,
    showsBackup: true,
  ),
  TabDestination(
    route: const SearchRoute(),
    label: (t) => t.search,
    icon: Icons.search_rounded,
    selectedIcon: Icons.search,
  ),
];

final List<PageRouteInfo> kTabRoutes = [for (final tab in kTabs) tab.route];

List<NavigationDestination> tabDestinations(BuildContext context, {required bool isReadonlyModeEnabled}) => [
  for (final tab in kTabs)
    NavigationDestination(
      label: tab.label(context.t),
      icon: _tabIcon(tab, Icon(tab.icon)),
      selectedIcon: _tabIcon(tab, Icon(tab.selectedIcon, color: context.primaryColor)),
      enabled: tab.enabledInReadonlyMode || !isReadonlyModeEnabled,
    ),
];

Widget _tabIcon(TabDestination tab, Icon icon) => tab.showsBackup ? BackupBadge(child: icon) : icon;

@RoutePage()
class TabShellPage extends ConsumerStatefulWidget {
  const TabShellPage({super.key});

  @override
  ConsumerState<TabShellPage> createState() => _TabShellPageState();
}

class _TabShellPageState extends ConsumerState<TabShellPage> {
  @override
  Widget build(BuildContext context) {
    final isScreenLandscape = context.orientation == Orientation.landscape;
    final isReadonlyModeEnabled = ref.watch(readonlyModeProvider);
    ref.watch(thumbnailStoreProvider);

    final navigationDestinations = tabDestinations(context, isReadonlyModeEnabled: isReadonlyModeEnabled);

    Widget navigationRail(TabsRouter tabsRouter) {
      return NavigationRail(
        destinations: navigationDestinations
            .map(
              (e) => NavigationRailDestination(
                icon: e.icon,
                label: Text(e.label),
                selectedIcon: e.selectedIcon,
                disabled: !e.enabled,
              ),
            )
            .toList(),
        onDestinationSelected: (index) => _onNavigationSelected(tabsRouter, index, ref),
        selectedIndex: tabsRouter.activeIndex,
        labelType: NavigationRailLabelType.all,
        groupAlignment: 0.0,
      );
    }

    return AutoTabsRouter(
      routes: kTabRoutes,
      duration: const Duration(milliseconds: 600),
      transitionBuilder: (context, child, animation) => FadeTransition(opacity: animation, child: child),
      builder: (context, child) {
        final tabsRouter = AutoTabsRouter.of(context);
        return PopScope(
          canPop: tabsRouter.activeIndex == 0,
          onPopInvokedWithResult: (didPop, _) {
            if (didPop) {
              return;
            }
            // Leaving the search box closes its suggestions, before another back leaves the page.
            final searchFocus = ref.read(searchInputFocusProvider);
            if (searchFocus.hasFocus) {
              searchFocus.unfocus();
            } else {
              tabsRouter.setActiveIndex(0);
            }
          },
          child: Scaffold(
            resizeToAvoidBottomInset: false,
            // Pages run behind the floating bar and get its height as bottom padding.
            extendBody: true,
            body: Stack(
              fit: StackFit.expand,
              children: [
                isScreenLandscape
                    ? Row(
                        children: [
                          navigationRail(tabsRouter),
                          const VerticalDivider(),
                          Expanded(child: child),
                        ],
                      )
                    : child,
                const ExportArrivalChip(),
              ],
            ),
            bottomNavigationBar: _BottomNavigationBar(tabsRouter: tabsRouter, destinations: navigationDestinations),
          ),
        );
      },
    );
  }
}

void _onNavigationSelected(TabsRouter router, int index, WidgetRef ref) {
  // On Photos page menu tapped
  if (router.activeIndex == kPhotoTabIndex && index == kPhotoTabIndex) {
    EventStream.shared.emit(const ScrollToTopEvent());
  }

  if (index == kPhotoTabIndex) {
    ref.invalidate(memoryLaneProvider);
  }

  if (router.activeIndex != kSearchTabIndex && index == kSearchTabIndex) {
    ref.read(searchPreFilterProvider.notifier).clear();
  }

  // On Search page tapped
  if (router.activeIndex == kSearchTabIndex && index == kSearchTabIndex) {
    ref.read(searchInputFocusProvider).requestFocus();
  }

  // The Library page lists the albums
  if (index == kLibraryTabIndex) {
    unawaited(ref.read(remoteAlbumProvider.notifier).refresh());
  }

  ref.read(hapticFeedbackProvider.notifier).selectionClick();
  router.setActiveIndex(index);
  ref.read(tabProvider.notifier).state = TabEnum.values[index];
}

class _BottomNavigationBar extends ConsumerStatefulWidget {
  const _BottomNavigationBar({required this.tabsRouter, required this.destinations});

  final List<NavigationDestination> destinations;
  final TabsRouter tabsRouter;

  @override
  ConsumerState createState() => _BottomNavigationBarState();
}

class _BottomNavigationBarState extends ConsumerState<_BottomNavigationBar> {
  bool hideNavigationBar = false;
  StreamSubscription? _eventSubscription;

  @override
  void initState() {
    super.initState();
    _eventSubscription = EventStream.shared.listen<MultiSelectToggleEvent>(_onEvent);
  }

  void _onEvent(MultiSelectToggleEvent event) {
    setState(() {
      hideNavigationBar = event.isEnabled;
    });
  }

  @override
  void dispose() {
    unawaited(_eventSubscription?.cancel());
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final isScreenLandscape = context.orientation == Orientation.landscape;

    if (isScreenLandscape) {
      return const SizedBox.shrink();
    }

    return AnimatedSwitcher(
      duration: kTabBarHideDuration,
      switchInCurve: Curves.easeOutCubic,
      switchOutCurve: Curves.easeInCubic,
      transitionBuilder: (child, animation) => SizeTransition(
        sizeFactor: animation,
        alignment: Alignment.topCenter,
        child: FadeTransition(opacity: animation, child: child),
      ),
      child: hideNavigationBar
          ? const SizedBox(key: ValueKey(false), width: double.infinity)
          : FloatingTabBar(
              key: const ValueKey(true),
              selectedIndex: widget.tabsRouter.activeIndex,
              onDestinationSelected: (index) => _onNavigationSelected(widget.tabsRouter, index, ref),
              destinations: widget.destinations,
            ),
    );
  }
}
