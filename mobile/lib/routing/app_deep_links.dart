import 'dart:async';

import 'package:auto_route/auto_route.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/infrastructure/repositories/memory_notification.repository.dart';
import 'package:immich_mobile/providers/infrastructure/memory_notification.provider.dart';
import 'package:immich_mobile/providers/routes.provider.dart';
import 'package:immich_mobile/routing/router.dart';
import 'package:immich_mobile/services/deep_link.service.dart';

/// Takes links, from Android or from a tapped notification, to their pages.
class AppDeepLinks {
  final WidgetRef _ref;

  const AppDeepLinks(this._ref);

  Future<DeepLink> build(PlatformDeepLink deepLink) async {
    final isColdStart = _isColdStart;
    // A tapped notification starts the app without a link of its own.
    final notificationLink = deepLink.initial
        ? await _ref.read(memoryNotificationRepositoryProvider).launchLink()
        : null;
    final uri = notificationLink ?? deepLink.uri;

    PageRouteInfo? route;
    if (uri.scheme == "immich") {
      route = await _ref.read(deepLinkServiceProvider).handleScheme(uri, _ref);
    } else if (uri.host == "my.immich.app") {
      route = await _ref.read(deepLinkServiceProvider).handleMyImmichApp(deepLink, _ref);
    } else {
      return DeepLink.path(deepLink.path);
    }

    if (route == null) {
      return isColdStart ? DeepLink.defaultPath : DeepLink.none;
    }

    // We need to replace the route if the destination is the current route
    if (!isColdStart) {
      _replaceOrPush(route);
      return DeepLink.none;
    }

    if (deepLink.initial) {
      return DeepLink([SplashScreenRoute(deepLink: route)]);
    }

    return DeepLink([
      // we need something to segue back to if the app was cold started
      if (isColdStart) const TabShellRoute(children: [MainTimelineRoute()]),
      route,
    ]);
  }

  /// Opens a notification tapped while the app was running. Stays put if what it links to is gone.
  Future<void> openNotification(String? payload) async {
    final uri = MemoryNotificationRepository.parseLink(payload);
    final route = uri == null ? null : await _ref.read(deepLinkServiceProvider).handleScheme(uri, _ref);
    if (route == null) {
      return;
    }

    if (_isColdStart) {
      unawaited(_ref.read(appRouterProvider).replaceAll([const TabShellRoute(), route]));
    } else {
      _replaceOrPush(route);
    }
  }

  bool get _isColdStart {
    final currentRouteName = _ref.read(currentRouteNameProvider);
    return currentRouteName == null || currentRouteName == SplashScreenRoute.name;
  }

  void _replaceOrPush(PageRouteInfo route) => unawaited(
    _ref.read(appRouterProvider).pushAndPopUntil(route, predicate: (r) => r.settings.name != route.routeName),
  );
}
