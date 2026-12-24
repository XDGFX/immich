import 'package:auto_route/auto_route.dart';
import 'package:flutter/material.dart' hide Route;
import 'package:flutter_test/flutter_test.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/memory.model.dart';
import 'package:immich_mobile/domain/services/asset.service.dart';
import 'package:immich_mobile/domain/services/memory.service.dart';
import 'package:immich_mobile/domain/services/remote_album.service.dart';
import 'package:immich_mobile/domain/services/timeline.service.dart';
import 'package:immich_mobile/infrastructure/repositories/memory_notification.repository.dart';
import 'package:immich_mobile/providers/infrastructure/memory_notification.provider.dart';
import 'package:immich_mobile/providers/routes.provider.dart';
import 'package:immich_mobile/routing/app_deep_links.dart';
import 'package:immich_mobile/routing/router.dart';
import 'package:immich_mobile/services/deep_link.service.dart';
import 'package:mocktail/mocktail.dart';

import '../factories/remote_asset_factory.dart';

class _MockMemoryService extends Mock implements MemoryService {}

class _MockNotifications extends Mock implements MemoryNotificationRepository {}

class _MockRouter extends Mock implements AppRouter {}

class _MockPlatformDeepLink extends Mock implements PlatformDeepLink {}

class _FakeRoute extends Fake implements PageRouteInfo<Object?> {}

class _FakeTimelineFactory extends Fake implements TimelineFactory {}

class _FakeAssetService extends Fake implements AssetService {}

class _FakeAlbumService extends Fake implements RemoteAlbumService {}

void main() {
  late _MockMemoryService memories;
  late _MockNotifications notifications;
  late _MockRouter router;

  final memory = Memory(
    id: 'memory-1',
    createdAt: DateTime(2026),
    updatedAt: DateTime(2026),
    ownerId: 'user-1',
    type: MemoryTypeEnum.collection,
    data: const MemoryData(kind: 'trip', title: 'Ten days in Tasmania'),
    isSaved: false,
    memoryAt: DateTime(2025),
    assets: [RemoteAssetFactory.create()],
  );
  final payload = MemoryNotificationRepository.linkTo(memory.id);

  setUpAll(() => registerFallbackValue(_FakeRoute()));

  setUp(() {
    memories = _MockMemoryService();
    notifications = _MockNotifications();
    router = _MockRouter();
    when(() => memories.get(any())).thenAnswer((_) async => null);
    when(() => memories.get(memory.id)).thenAnswer((_) async => memory);
    when(() => notifications.launchLink()).thenAnswer((_) async => null);
    when(
      () => router.pushAndPopUntil<Object?>(any(), predicate: any(named: 'predicate')),
    ).thenAnswer((_) async => null);
    when(() => router.replaceAll(any())).thenAnswer((_) async {});
  });

  Future<AppDeepLinks> pumpLinks(WidgetTester tester, {String? currentRoute}) async {
    late AppDeepLinks links;
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          appRouterProvider.overrideWithValue(router),
          currentRouteNameProvider.overrideWith((_) => currentRoute),
          memoryNotificationRepositoryProvider.overrideWithValue(notifications),
          deepLinkServiceProvider.overrideWithValue(
            DeepLinkService(_FakeTimelineFactory(), _FakeAssetService(), _FakeAlbumService(), memories, null),
          ),
        ],
        child: Consumer(
          builder: (_, ref, _) {
            links = AppDeepLinks(ref);
            return const SizedBox.shrink();
          },
        ),
      ),
    );
    return links;
  }

  /// How the router asks for the first page when the launcher or a notification starts the app.
  PlatformDeepLink launch() {
    final link = _MockPlatformDeepLink();
    when(() => link.uri).thenReturn(Uri.parse('/'));
    when(() => link.path).thenReturn('/');
    when(() => link.initial).thenReturn(true);
    return link;
  }

  List<Memory> openedBy(PageRouteInfo<Object?>? route) => (route!.args! as MemoryRouteArgs).memories;

  group('a tap that starts the app', () {
    testWidgets('opens the memory behind the splash screen', (tester) async {
      when(() => notifications.launchLink()).thenAnswer((_) async => Uri.parse(payload));
      final links = await pumpLinks(tester);

      final deepLink = await links.build(launch()) as dynamic;

      final splash = (deepLink.routes as List<PageRouteInfo<Object?>>).single;
      expect(splash.routeName, SplashScreenRoute.name);
      expect(openedBy((splash.args! as SplashScreenRouteArgs).deepLink), [memory]);
    });

    testWidgets('starts as usual when the memory is gone', (tester) async {
      when(
        () => notifications.launchLink(),
      ).thenAnswer((_) async => Uri.parse(MemoryNotificationRepository.linkTo('deleted')));
      final links = await pumpLinks(tester);

      expect(await links.build(launch()), DeepLink.defaultPath);
    });

    testWidgets('starts as usual when the memory has no photos left', (tester) async {
      when(() => memories.get(memory.id)).thenAnswer((_) async => memory.copyWith(assets: []));
      when(() => notifications.launchLink()).thenAnswer((_) async => Uri.parse(payload));
      final links = await pumpLinks(tester);

      expect(await links.build(launch()), DeepLink.defaultPath);
    });
  });

  group('a tap while the app runs', () {
    testWidgets('opens the memory over the current page', (tester) async {
      final links = await pumpLinks(tester, currentRoute: TabShellRoute.name);

      await links.openNotification(payload);

      final route =
          verify(
                () => router.pushAndPopUntil<Object?>(captureAny(), predicate: any(named: 'predicate')),
              ).captured.single
              as PageRouteInfo<Object?>;
      expect(openedBy(route), [memory]);
    });

    testWidgets('replaces the splash screen, so that back leads to the timeline', (tester) async {
      final links = await pumpLinks(tester, currentRoute: SplashScreenRoute.name);

      await links.openNotification(payload);

      final routes = verify(() => router.replaceAll(captureAny())).captured.single as List<PageRouteInfo<Object?>>;
      expect(routes.first.routeName, TabShellRoute.name);
      expect(openedBy(routes.last), [memory]);
    });

    testWidgets('stays put when the memory is gone', (tester) async {
      final links = await pumpLinks(tester, currentRoute: TabShellRoute.name);

      await links.openNotification(MemoryNotificationRepository.linkTo('deleted'));

      verifyZeroInteractions(router);
    });
  });
}
