import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/platform/image_clipboard_api.g.dart';
import 'package:immich_mobile/presentation/actions/action.widget.dart';
import 'package:immich_mobile/presentation/actions/copy_locked_image.action.dart';
import 'package:immich_mobile/providers/infrastructure/platform.provider.dart';
import 'package:immich_ui/immich_ui.dart';
import 'package:mocktail/mocktail.dart';

import '../../factories/remote_asset_factory.dart';
import '../presentation_context.dart';

class _MockImageClipboardApi extends Mock implements ImageClipboardApi {}

void main() {
  late PresentationContext context;
  late _MockImageClipboardApi clipboard;

  setUp(() async {
    context = await PresentationContext.create();
    clipboard = _MockImageClipboardApi();
  });

  tearDown(() async {
    await context.dispose();
  });

  RemoteAsset owned({AssetVisibility visibility = .locked, AssetType type = .image}) =>
      RemoteAssetFactory.create(ownerId: context.currentUser.id, visibility: visibility, type: type);

  Future<void> pump(WidgetTester tester, BaseAsset asset) => tester.pumpTestWidget(
    context,
    const ActionIconButton(action: CopyLockedImageAction(source: .timeline)),
    overrides: [
      ...context.selected({asset}),
      imageClipboardApiProvider.overrideWithValue(clipboard),
    ],
  );

  testWidgets('copies the downloaded photo and leaves no other copy of it', (tester) async {
    debugDefaultTargetPlatformOverride = TargetPlatform.android;
    final asset = owned();
    final file = File('/cache/copy-1/photo.jpg');
    final media = context.repository.assetMedia.api;
    registerFallbackValue(asset);
    when(
      () => media.downloadPasteableToCache(
        any(),
        cancelCompleter: any(named: 'cancelCompleter'),
        onProgress: any(named: 'onProgress'),
      ),
    ).thenAnswer((_) async => file);
    when(() => media.cleanupTempFiles(any())).thenAnswer((_) async {});
    when(() => clipboard.copyForAMinute(any())).thenAnswer((_) async => true);

    await pump(tester, asset);
    await tester.tap(find.byType(ImmichIconButton));
    await tester.pumpAndSettle();
    debugDefaultTargetPlatformOverride = null;

    verify(() => clipboard.copyForAMinute(file.path)).called(1);
    final cleaned = verify(() => media.cleanupTempFiles(captureAny())).captured.single as List<FileSystemEntity>;
    expect(cleaned.single.path, file.parent.path);
  });

  for (final (name, asset) in [
    ('a photo that is not locked', () => owned(visibility: .timeline)),
    ('a locked video', () => owned(type: .video)),
  ]) {
    testWidgets('is hidden for $name', (tester) async {
      debugDefaultTargetPlatformOverride = TargetPlatform.android;
      await pump(tester, asset());
      debugDefaultTargetPlatformOverride = null;

      expect(find.byType(ImmichIconButton), findsNothing);
    });
  }
}
