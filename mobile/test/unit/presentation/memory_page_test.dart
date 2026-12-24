import 'dart:async';
import 'dart:ffi' hide Size;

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
  late List<String> previews;

  setUp(() async {
    context = await PresentationContext.create();
    notifications = _MockMemoryNotificationService();
    previews = [];
    when(() => notifications.markSeen(any())).thenAnswer((_) async {});

    Future<Object?> image(int width) async => [
      {'pointer': malloc<Uint8>(width * width * 4).address, 'width': width, 'height': width, 'rowBytes': width * 4},
    ];
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
      ..setMockDecodedMessageHandler<Object?>(
        const BasicMessageChannel('$remoteApi.requestImage', RemoteImageApi.pigeonChannelCodec),
        (message) {
          final url = Uri.parse((message! as List<Object?>).first! as String);
          if (url.queryParameters['size'] != 'preview') {
            return image(2);
          }
          previews.add(url.pathSegments[url.pathSegments.length - 2]);
          return image(previewWidth);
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

  List<BaseAsset> shownAssets(WidgetTester tester) => [
    for (final card in tester.widgetList<MemoryCard>(find.byType(MemoryCard))) card.asset,
  ];

  double barValue(WidgetTester tester) =>
      tester.widget<MemoryProgressIndicator>(find.byType(MemoryProgressIndicator)).value;

  Future<void> pumpPage(WidgetTester tester, List<Memory> memories) => tester.pumpTestWidget(
    context,
    MemoryPage(memories: memories, memoryIndex: 0),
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

      await tester.fling(find.byType(PageView).first, const Offset(0, -500), 2000);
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

    testWidgets('only the photos either side are held full size', (tester) async {
      final memory = newMemory(type: MemoryTypeEnum.onThisDay, memoryAt: DateTime(2025, 10, 7), photos: 8);
      watch([memory]);
      await pumpPage(tester, [memory]);
      for (var i = 0; i < 4; i++) {
        await loadImages(tester);
        await tapNext(tester);
        await tester.pump();
      }
      await loadImages(tester);

      final size = tester.view.physicalSize / tester.view.devicePixelRatio;
      ImageCacheStatus status(ImageProvider provider) => PaintingBinding.instance.imageCache.statusForKey(provider);
      final photos = [for (final asset in memory.assets) status(getFullImageProvider(asset, size: size))];
      expect(photos.sublist(3, 6).every((photo) => photo.tracked), isTrue);
      expect([...photos.sublist(0, 3), ...photos.sublist(6)].any((photo) => photo.live), isFalse);
      expect(previews, unorderedEquals([for (final asset in memory.assets.take(6)) asset.id]));
      expect(
        memory.assets.sublist(3, 6).every((asset) => status(ThumbHashProvider(thumbHash: asset.thumbHash!)).live),
        isTrue,
      );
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
      await tester.pump(const Duration(milliseconds: 250));
      expect(shownAssets(tester), unorderedEquals([first.assets[1], second.assets[0]]));
      await tester.pump(const Duration(milliseconds: 300));
      await loadImages(tester);
      expect(shownAssets(tester), [second.assets[0]]);

      await tapPrevious(tester);
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 250));
      expect(shownAssets(tester), unorderedEquals([first.assets[1], second.assets[0]]));
      await tester.pump(const Duration(milliseconds: 300));
      await loadImages(tester);
      expect(shownAssets(tester), [first.assets[1]]);
      expect(tester.widget<MemoryCard>(find.byType(MemoryCard)).isCurrent, isTrue);
      expect(barValue(tester), 1);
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

    testWidgets('a finger still drags the photo along', (tester) async {
      final memory = newMemory(type: MemoryTypeEnum.onThisDay, memoryAt: DateTime(2025, 10, 7));
      watch([memory]);
      await pumpPage(tester, [memory]);

      final finger = await tester.startGesture(const Offset(700, 300));
      await finger.moveBy(const Offset(-100, 0));
      await finger.moveBy(const Offset(-200, 0));
      await tester.pump();
      expect(shownAssets(tester), [memory.assets[0], memory.assets[1]]);

      await finger.moveBy(const Offset(-300, 0));
      await finger.up();
      await tester.pumpAndSettle();
      expect(shownAssets(tester), [memory.assets[1]]);
      await loadImages(tester);
    });
  });
}
