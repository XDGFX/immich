import 'dart:async';
import 'dart:ffi' hide Size;

import 'package:auto_route/auto_route.dart';
import 'package:ffi/ffi.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/memory.model.dart';
import 'package:immich_mobile/domain/services/memory_notification.service.dart';
import 'package:immich_mobile/platform/local_image_api.g.dart';
import 'package:immich_mobile/platform/remote_image_api.g.dart';
import 'package:immich_mobile/presentation/pages/memory.page.dart';
import 'package:immich_mobile/presentation/widgets/images/full_image.widget.dart';
import 'package:immich_mobile/presentation/widgets/images/image_provider.dart';
import 'package:immich_mobile/presentation/widgets/images/thumb_hash_provider.dart';
import 'package:immich_mobile/presentation/widgets/memory/memory_card.widget.dart';
import 'package:immich_mobile/providers/infrastructure/memory_notification.provider.dart';
import 'package:immich_mobile/widgets/memories/memory_epilogue.dart';
import 'package:immich_mobile/widgets/memories/memory_progress_indicator.dart';
import 'package:mocktail/mocktail.dart';

import '../factories/remote_asset_factory.dart';
import 'presentation_context.dart';

class _MockMemoryNotificationService extends Mock implements MemoryNotificationService {}

const remoteApi = 'dev.flutter.pigeon.immich_mobile.RemoteImageApi';
const localApi = 'dev.flutter.pigeon.immich_mobile.LocalImageApi';
const previewWidth = 4;

void main() {
  late PresentationContext context;

  late _MockMemoryNotificationService notifications;

  setUp(() async {
    context = await PresentationContext.create();
    notifications = _MockMemoryNotificationService();
    when(() => notifications.markSeen(any())).thenAnswer((_) async {});

    Future<Object?> image(int width) async => [
      {'pointer': malloc<Uint8>(width * width * 4).address, 'width': width, 'height': width, 'rowBytes': width * 4},
    ];
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
      ..setMockDecodedMessageHandler<Object?>(
        const BasicMessageChannel('$remoteApi.requestImage', RemoteImageApi.pigeonChannelCodec),
        (message) {
          final url = Uri.parse((message! as List<Object?>).first! as String);
          return image(url.queryParameters['size'] == 'preview' ? previewWidth : 2);
        },
      )
      ..setMockDecodedMessageHandler<Object?>(
        const BasicMessageChannel('$remoteApi.cancelRequest', RemoteImageApi.pigeonChannelCodec),
        (_) async => [null],
      )
      ..setMockDecodedMessageHandler<Object?>(
        const BasicMessageChannel('$localApi.getThumbhash', LocalImageApi.pigeonChannelCodec),
        (_) => image(2),
      );
  });
  tearDown(() async {
    PaintingBinding.instance.imageCache
      ..clear()
      ..clearLiveImages();
    await context.dispose();
  });

  Memory newMemory({required MemoryTypeEnum type, required DateTime memoryAt, String? personName, int photos = 3}) =>
      Memory(
        id: 'memory-${memoryAt.toIso8601String()}',
        createdAt: DateTime(2026),
        updatedAt: DateTime(2026),
        ownerId: 'user-1',
        type: type,
        data: MemoryData(year: memoryAt.year, personName: personName),
        isSaved: false,
        memoryAt: memoryAt,
        assets: [
          for (var i = 0; i < photos; i++) RemoteAssetFactory.create().copyWith(thumbHash: 'hash-${memoryAt.year}-$i'),
        ],
      );

  void watch(List<Memory> memories) {
    for (final asset in memories.expand((memory) => memory.assets)) {
      when(() => context.service.asset.service.watchAsset(asset)).thenAnswer((_) => const Stream.empty());
    }
  }

  Future<void> loadImages(WidgetTester tester) async {
    for (var i = 0; i < 20; i++) {
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 5)));
      await tester.pump(const Duration(milliseconds: 25));
    }
  }

  Future<void> tapNext(WidgetTester tester) => tester.tapAt(const Offset(760, 400));
  Future<void> tapPrevious(WidgetTester tester) => tester.tapAt(const Offset(40, 400));

  /// Flicks from the middle by [dx], negative for a finger moving left.
  Future<void> swipe(WidgetTester tester, double dx) => tester.flingFrom(const Offset(400, 300), Offset(dx, 0), 2000);

  List<BaseAsset> shownAssets(WidgetTester tester) => [
    for (final card in tester.widgetList<MemoryCard>(find.byType(MemoryCard))) card.asset,
  ];

  double barValue(WidgetTester tester) =>
      tester.widget<MemoryProgressIndicator>(find.byType(MemoryProgressIndicator)).value;

  Future<void> pumpPage(WidgetTester tester, List<Memory> memories, {int memoryIndex = 0}) => tester.pumpTestWidget(
    context,
    MemoryPage(memories: memories, memoryIndex: memoryIndex),
    overrides: [memoryNotificationServiceProvider.overrideWithValue(notifications)],
    expectSettle: false,
  );

  group('MemoryPage', () {
    testWidgets('marks each memory as seen when it comes on show', (tester) async {
      final first = newMemory(type: MemoryTypeEnum.onThisDay, memoryAt: DateTime(2025, 10, 7));
      final second = newMemory(type: MemoryTypeEnum.onThisDay, memoryAt: DateTime(2024, 10, 7));
      for (final asset in [...first.assets, ...second.assets]) {
        when(() => context.service.asset.service.watchAsset(asset)).thenAnswer((_) => const Stream.empty());
      }

      await pumpPage(tester, [first, second]);
      verify(() => notifications.markSeen(first.id)).called(1);
      verifyNever(() => notifications.markSeen(second.id));

      await swipe(tester, -300);
      await tester.pumpAndSettle();
      verify(() => notifications.markSeen(second.id)).called(1);

      await tester.pump(const Duration(seconds: 2));
    });

    testWidgets('a tap shows the next photo in one frame, already loaded, and steps the bar', (tester) async {
      final memory = newMemory(type: MemoryTypeEnum.onThisDay, memoryAt: DateTime(2025, 10, 7));
      watch([memory]);
      await pumpPage(tester, [memory]);
      await loadImages(tester);

      await tapNext(tester);
      await tester.pump();

      expect(shownAssets(tester), [memory.assets[1]]);
      final photo = tester.widget<RawImage>(
        find.descendant(of: find.byType(FullImage), matching: find.byType(RawImage)),
      );
      expect(photo.image?.width, previewWidth);
      expect(barValue(tester), closeTo(2 / 3, 0.001));

      await tapPrevious(tester);
      await tester.pump();
      expect(shownAssets(tester), [memory.assets[0]]);
      expect(barValue(tester), closeTo(1 / 3, 0.001));
    });

    testWidgets('every quick tap counts', (tester) async {
      final memory = newMemory(type: MemoryTypeEnum.onThisDay, memoryAt: DateTime(2025, 10, 7), photos: 5);
      watch([memory]);
      await pumpPage(tester, [memory]);

      await tapNext(tester);
      await tapNext(tester);
      await tapNext(tester);
      await tapPrevious(tester);
      await tester.pump();

      expect(shownAssets(tester), [memory.assets[2]]);
      await loadImages(tester);
    });

    testWidgets('holds the photos a tap or a swipe can reach, and no others', (tester) async {
      final memories = [
        for (final year in [2025, 2024, 2023])
          newMemory(type: MemoryTypeEnum.onThisDay, memoryAt: DateTime(year, 10, 7), photos: 8),
      ];
      final [before, memory, after] = memories;
      watch(memories);
      await pumpPage(tester, memories, memoryIndex: 1);
      for (var i = 0; i < 4; i++) {
        await loadImages(tester);
        await tapNext(tester);
        await tester.pump();
      }
      await loadImages(tester);

      final size = tester.view.physicalSize / tester.view.devicePixelRatio;
      bool live(ImageProvider provider) => PaintingBinding.instance.imageCache.statusForKey(provider).live;
      final expected = [...memory.assets.sublist(3, 6), before.assets.first, after.assets.first];
      expect([
        for (final asset in memories.expand((memory) => memory.assets))
          if (live(getFullImageProvider(asset, size: size))) asset.id,
      ], unorderedEquals([for (final asset in expected) asset.id]));
      expect(expected.every((asset) => live(ThumbHashProvider(thumbHash: asset.thumbHash!))), isTrue);
    });

    testWidgets('going to another memory is a transition, both ways, and back lands on the last photo', (tester) async {
      final first = newMemory(type: MemoryTypeEnum.onThisDay, memoryAt: DateTime(2025, 10, 7), photos: 2);
      final second = newMemory(type: MemoryTypeEnum.onThisDay, memoryAt: DateTime(2024, 10, 7), photos: 2);
      watch([first, second]);
      await pumpPage(tester, [first, second]);
      await tapNext(tester);
      await tester.pump();

      await tapNext(tester);
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 100));
      expect(shownAssets(tester), unorderedEquals([first.assets[1], second.assets[0]]));
      await tester.pump(const Duration(milliseconds: 500));
      await loadImages(tester);
      expect(shownAssets(tester), [second.assets[0]]);

      await tapPrevious(tester);
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 100));
      expect(shownAssets(tester), unorderedEquals([first.assets[1], second.assets[0]]));
      await tester.pump(const Duration(milliseconds: 500));
      await loadImages(tester);
      expect(shownAssets(tester), [first.assets[1]]);
      expect(tester.widget<MemoryCard>(find.byType(MemoryCard)).isCurrent, isTrue);
      expect(barValue(tester), 1);
    });

    testWidgets('a tap during the change of memory counts too', (tester) async {
      final first = newMemory(type: MemoryTypeEnum.onThisDay, memoryAt: DateTime(2025, 10, 7), photos: 1);
      final second = newMemory(type: MemoryTypeEnum.onThisDay, memoryAt: DateTime(2024, 10, 7));
      watch([first, second]);
      await pumpPage(tester, [first, second]);

      await tapNext(tester);
      await tester.pump(const Duration(milliseconds: 50));
      await tapNext(tester);
      await tester.pump();

      expect(shownAssets(tester), [second.assets[1]]);
      await loadImages(tester);
    });

    testWidgets('a tap after the last photo of the last memory opens the closing page', (tester) async {
      final memory = newMemory(type: MemoryTypeEnum.onThisDay, memoryAt: DateTime(2025, 10, 7), photos: 1);
      watch([memory]);
      await pumpPage(tester, [memory]);

      await tapNext(tester);
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 600));
      await tester.pump();

      expect(find.byType(MemoryEpilogue), findsOneWidget);
      expect(find.byType(MemoryCard), findsNothing);
      await loadImages(tester);
    });

    testWidgets('a swipe follows the finger to the first photo of the next or previous memory', (tester) async {
      final first = newMemory(type: MemoryTypeEnum.onThisDay, memoryAt: DateTime(2025, 10, 7));
      final second = newMemory(type: MemoryTypeEnum.onThisDay, memoryAt: DateTime(2024, 10, 7));
      watch([first, second]);
      await pumpPage(tester, [first, second]);
      await tapNext(tester);
      await tester.pump();

      final finger = await tester.startGesture(const Offset(700, 300));
      await finger.moveBy(const Offset(-50, 0));
      final start = tester.getTopLeft(find.byType(MemoryCard)).dx;
      await finger.moveBy(const Offset(-200, 0));
      await tester.pump();
      expect(shownAssets(tester), [first.assets[1], second.assets[0]]);
      expect(tester.getTopLeft(find.byType(MemoryCard).first).dx, closeTo(start - 200, 1));
      await finger.moveBy(const Offset(-300, 0));
      await finger.up();
      await tester.pumpAndSettle();
      expect(shownAssets(tester), [second.assets[0]]);

      await swipe(tester, 300);
      await tester.pumpAndSettle();
      expect(shownAssets(tester), [first.assets[0]]);
      await loadImages(tester);
    });

    testWidgets('a short slow drag springs back to the same photo', (tester) async {
      final first = newMemory(type: MemoryTypeEnum.onThisDay, memoryAt: DateTime(2025, 10, 7));
      final second = newMemory(type: MemoryTypeEnum.onThisDay, memoryAt: DateTime(2024, 10, 7));
      watch([first, second]);
      await pumpPage(tester, [first, second]);
      await tapNext(tester);
      await tester.pump();

      await tester.timedDragFrom(const Offset(600, 300), const Offset(-200, 0), const Duration(seconds: 2));
      await tester.pumpAndSettle();

      expect(shownAssets(tester), [first.assets[1]]);
      verifyNever(() => notifications.markSeen(second.id));
      await loadImages(tester);
    });

    testWidgets('a tap while a swipe settles steps from the memory swiped to', (tester) async {
      final first = newMemory(type: MemoryTypeEnum.onThisDay, memoryAt: DateTime(2025, 10, 7));
      final second = newMemory(type: MemoryTypeEnum.onThisDay, memoryAt: DateTime(2024, 10, 7));
      watch([first, second]);
      await pumpPage(tester, [first, second]);

      await swipe(tester, -100);
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 20));
      expect(shownAssets(tester), [first.assets[0], second.assets[0]]);
      await tester.tapAt(const Offset(420, 400));
      await tester.pump();

      expect(shownAssets(tester), [second.assets[1]]);
      await tester.pumpAndSettle();
      expect(shownAssets(tester), [second.assets[1]]);
      await loadImages(tester);
    });

    testWidgets('two quick swipes go two memories on', (tester) async {
      final memories = [
        for (final year in [2025, 2024, 2023])
          newMemory(type: MemoryTypeEnum.onThisDay, memoryAt: DateTime(year, 10, 7)),
      ];
      watch(memories);
      await pumpPage(tester, memories);

      await swipe(tester, -100);
      await tester.pump(const Duration(milliseconds: 20));
      await swipe(tester, -100);
      await tester.pumpAndSettle();

      expect(shownAssets(tester), [memories[2].assets[0]]);
      await loadImages(tester);
    });

    testWidgets('a drag the system takes over for its back gesture changes nothing', (tester) async {
      final first = newMemory(type: MemoryTypeEnum.onThisDay, memoryAt: DateTime(2025, 10, 7));
      final second = newMemory(type: MemoryTypeEnum.onThisDay, memoryAt: DateTime(2024, 10, 7));
      watch([first, second]);
      await pumpPage(tester, [first, second]);

      final finger = await tester.startGesture(const Offset(799, 300));
      for (var i = 1; i <= 5; i++) {
        await finger.moveBy(const Offset(-20, 0), timeStamp: Duration(milliseconds: 10 * i));
      }
      await finger.cancel(timeStamp: const Duration(milliseconds: 60));
      await tester.pumpAndSettle();

      expect(shownAssets(tester), [first.assets[0]]);
      verifyNever(() => notifications.markSeen(second.id));
      await loadImages(tester);
    });

    testWidgets('a swipe leads to the closing page and back, and starting over returns to the first memory', (
      tester,
    ) async {
      final first = newMemory(type: MemoryTypeEnum.onThisDay, memoryAt: DateTime(2025, 10, 7));
      final second = newMemory(type: MemoryTypeEnum.onThisDay, memoryAt: DateTime(2024, 10, 7));
      watch([first, second]);
      await pumpPage(tester, [first, second], memoryIndex: 1);
      Future<void> settle() async {
        await tester.pump();
        await tester.pump(const Duration(milliseconds: 1100));
        await tester.pump();
      }

      await swipe(tester, -300);
      await settle();
      expect(find.byType(MemoryEpilogue), findsOneWidget);
      expect(find.byType(MemoryCard), findsNothing);

      await swipe(tester, 300);
      await settle();
      expect(find.byType(MemoryEpilogue), findsNothing);
      expect(shownAssets(tester), [second.assets[0]]);

      await swipe(tester, -300);
      await settle();
      await tester.tap(find.byType(TextButton));
      await settle();
      expect(shownAssets(tester), [first.assets[0]]);
      await loadImages(tester);
    });

    group('closing', () {
      /// Opens the viewer over another page, so that it can be closed.
      Future<Memory> open(WidgetTester tester) async {
        final memory = newMemory(type: MemoryTypeEnum.onThisDay, memoryAt: DateTime(2025, 10, 7));
        watch([memory]);
        final router = RootStackRouter.build(
          routes: [
            NamedRouteDef(name: 'Home', path: '/', builder: (_, _) => const SizedBox.shrink()),
            NamedRouteDef(
              name: 'Memory',
              path: '/memory',
              builder: (_, _) => MemoryPage(memories: [memory], memoryIndex: 0),
            ),
          ],
        );
        addTearDown(router.dispose);
        await tester.pumpTestWidget(
          context,
          Router.withConfig(config: router.config()),
          overrides: [memoryNotificationServiceProvider.overrideWithValue(notifications)],
        );
        unawaited(router.pushPath('/memory'));
        await tester.pump();
        await tester.pump(const Duration(seconds: 1));
        return memory;
      }

      Future<void> settle(WidgetTester tester) async {
        await tester.pump();
        await tester.pump(const Duration(seconds: 1));
        await tester.pump();
      }

      for (final (name, dy) in [('up', -300.0), ('down', 300.0)]) {
        testWidgets('a swipe $name on a photo closes the viewer', (tester) async {
          await open(tester);

          await tester.flingFrom(const Offset(400, 300), Offset(0, dy), 2000);
          await settle(tester);

          expect(find.byType(MemoryPage), findsNothing);
          await loadImages(tester);
        });

        testWidgets('a long slow pull $name closes the viewer', (tester) async {
          await open(tester);

          await tester.timedDragFrom(const Offset(400, 300), Offset(0, dy * 0.8), const Duration(seconds: 2));
          await settle(tester);

          expect(find.byType(MemoryPage), findsNothing);
          await loadImages(tester);
        });
      }

      testWidgets('a short slow pull follows the finger, then springs back', (tester) async {
        final memory = await open(tester);
        final top = tester.getTopLeft(find.byType(MemoryCard)).dy;

        final finger = await tester.startGesture(const Offset(400, 300));
        await finger.moveBy(const Offset(0, 50));
        final start = tester.getTopLeft(find.byType(MemoryCard)).dy;
        await finger.moveBy(const Offset(0, 60), timeStamp: const Duration(seconds: 1));
        await tester.pump();
        expect(tester.getTopLeft(find.byType(MemoryCard)).dy, greaterThan(start));
        await finger.up(timeStamp: const Duration(seconds: 2));
        await settle(tester);

        expect(shownAssets(tester), [memory.assets[0]]);
        expect(tester.getTopLeft(find.byType(MemoryCard)).dy, top);
        await loadImages(tester);
      });

      testWidgets('a flick back against the pull keeps the viewer open', (tester) async {
        await open(tester);

        final finger = await tester.startGesture(const Offset(400, 200));
        await finger.moveBy(const Offset(0, 50), timeStamp: const Duration(milliseconds: 50));
        await finger.moveBy(const Offset(0, 220), timeStamp: const Duration(milliseconds: 100));
        for (var i = 1; i <= 5; i++) {
          await finger.moveBy(const Offset(0, -10), timeStamp: Duration(milliseconds: 1000 + 10 * i));
        }
        await finger.up(timeStamp: const Duration(milliseconds: 1055));
        await settle(tester);

        expect(find.byType(MemoryPage), findsOneWidget);
        await loadImages(tester);
      });

      testWidgets('a pull the system takes over for its own gesture keeps the viewer open', (tester) async {
        await open(tester);

        final finger = await tester.startGesture(const Offset(400, 590));
        for (var i = 1; i <= 5; i++) {
          await finger.moveBy(const Offset(0, -50), timeStamp: Duration(milliseconds: 10 * i));
        }
        await finger.cancel(timeStamp: const Duration(milliseconds: 60));
        await settle(tester);

        expect(find.byType(MemoryPage), findsOneWidget);
        await loadImages(tester);
      });

      testWidgets('a swipe up on the closing page closes the viewer', (tester) async {
        await open(tester);
        await swipe(tester, -300);
        await settle(tester);
        expect(find.byType(MemoryEpilogue), findsOneWidget);

        await tester.flingFrom(const Offset(400, 500), const Offset(0, -300), 2000);
        await settle(tester);

        expect(find.byType(MemoryPage), findsNothing);
        await loadImages(tester);
      });
    });
  });
}
