import 'dart:async';

import 'package:easy_localization/easy_localization.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/constants/locales.dart';
import 'package:immich_mobile/domain/models/timeline.model.dart';
import 'package:immich_mobile/domain/services/timeline.service.dart';
import 'package:immich_mobile/generated/codegen_loader.g.dart';
import 'package:immich_mobile/presentation/widgets/asset_viewer/asset_viewer.page.dart';
import 'package:immich_mobile/providers/asset_viewer/asset_turn.provider.dart';
import 'package:immich_mobile/providers/asset_viewer/asset_viewer.provider.dart';
import 'package:immich_mobile/providers/infrastructure/timeline.provider.dart';
import 'package:mocktail/mocktail.dart';

import '../../../fixtures/asset.stub.dart';
import '../../../unit/presentation/presentation_context.dart';

class _SeededAssetViewerNotifier extends AssetViewerStateNotifier {
  @override
  AssetViewerState build() {
    super.build();
    return AssetViewerState(currentAsset: LocalAssetStub.image1);
  }
}

void main() {
  late PresentationContext context;

  setUp(() async {
    context = await PresentationContext.create();
  });

  tearDown(() async {
    await context.dispose();
  });

  testWidgets('can be neither swiped nor left while a turn is under way', (tester) async {
    when(() => context.service.asset.service.watchAsset(any())).thenAnswer((_) => const Stream.empty());
    final assets = [LocalAssetStub.image1, LocalAssetStub.image2];
    final timeline = TimelineService((
      assetSource: (index, count) async => assets.skip(index).take(count).toList(),
      bucketSource: () => Stream.value(const [Bucket(assetCount: 2)]),
      origin: TimelineOrigin.main,
    ));
    final navigator = GlobalKey<NavigatorState>();

    await tester.pumpWidget(
      EasyLocalization(
        supportedLocales: locales.values.toList(),
        path: translationsPath,
        startLocale: locales.values.first,
        fallbackLocale: locales.values.first,
        saveLocale: false,
        useFallbackTranslations: true,
        assetLoader: const CodegenLoader(),
        child: ProviderScope(
          overrides: [
            ...context.overrides,
            timelineServiceProvider.overrideWithValue(timeline),
            assetViewerProvider.overrideWith(_SeededAssetViewerNotifier.new),
          ],
          child: Builder(
            builder: (context) => MaterialApp(
              navigatorKey: navigator,
              localizationsDelegates: context.localizationDelegates,
              supportedLocales: context.supportedLocales,
              locale: context.locale,
              home: const SizedBox(),
            ),
          ),
        ),
      ),
    );
    await tester.pump();

    Future<void> settle() async {
      for (var i = 0; i < 10; i++) {
        await tester.pump(const Duration(milliseconds: 100));
      }
      // Pictures cannot load here.
      tester.takeException();
    }

    unawaited(
      navigator.currentState!.push(
        MaterialPageRoute(builder: (_) => const Material(child: AssetViewer(initialIndex: 0))),
      ),
    );
    await settle();

    final container = ProviderScope.containerOf(tester.element(find.byType(AssetViewer)));
    final pages = tester.widget<PageView>(find.byType(PageView)).controller!;
    final isSaved = Completer<bool>();
    final turn = AssetTurn(assetId: 'turning', clockwise: true, isSaved: isSaved.future);
    unawaited(container.read(assetTurnProvider.notifier).start(turn));
    await tester.pump();

    Future<void> swipe() async {
      await tester.flingFrom(const Offset(600, 300), const Offset(-500, 0), 2000);
      await settle();
    }

    await swipe();
    expect(pages.page, 0);
    await navigator.currentState!.maybePop();
    await settle();
    expect(find.byType(AssetViewer), findsOneWidget);

    isSaved.complete(true);
    turn.settle();
    await settle();

    await swipe();
    expect(pages.page, 1);
    await navigator.currentState!.maybePop();
    await settle();
    expect(find.byType(AssetViewer), findsNothing);
  });
}
