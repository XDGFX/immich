import 'dart:async';

import 'package:easy_localization/easy_localization.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/constants/locales.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/timeline.model.dart';
import 'package:immich_mobile/domain/services/timeline.service.dart';
import 'package:immich_mobile/generated/codegen_loader.g.dart';
import 'package:immich_mobile/presentation/widgets/asset_viewer/asset_stack.provider.dart';
import 'package:immich_mobile/presentation/widgets/asset_viewer/asset_turner.widget.dart';
import 'package:immich_mobile/presentation/widgets/asset_viewer/asset_viewer.page.dart';
import 'package:immich_mobile/providers/asset_viewer/asset_viewer.provider.dart';
import 'package:immich_mobile/providers/infrastructure/asset.provider.dart';
import 'package:immich_mobile/providers/infrastructure/timeline.provider.dart';
import 'package:mocktail/mocktail.dart';

import '../../../service.mocks.dart';
import '../../../unit/factories/local_asset_factory.dart';
import '../../../unit/factories/remote_asset_factory.dart';
import '../../../unit/presentation/presentation_context.dart';

/// The stacks of a library, by the id of their tile. Read when asked for, as from the database.
class _Library {
  List<BaseAsset> tiles;
  Map<String, List<BaseAsset>> stacks;
  Future<void> loading = Future.value();
  final buckets = StreamController<List<Bucket>>();

  _Library(this.tiles, this.stacks);

  void reload() => buckets.add([Bucket(assetCount: tiles.length)]);
}

class _LibraryStacks extends StackChildrenNotifier {
  final _Library library;
  _LibraryStacks(this.library);

  @override
  Future<List<BaseAsset>> build(BaseAsset asset) async {
    await library.loading;
    return library.stacks[asset.id] ?? const [];
  }
}

void main() {
  late PresentationContext context;
  late ProviderContainer container;
  late MockAssetService assetService;

  setUpAll(() => registerFallbackValue(LocalAssetFactory.create()));

  setUp(() async {
    context = await PresentationContext.create();
    assetService = MockAssetService();
    when(() => assetService.watchAsset(any())).thenAnswer((_) => const Stream.empty());
    when(() => assetService.watchExif(any())).thenAnswer((_) => const Stream.empty());
  });

  tearDown(() async {
    await context.dispose();
  });

  Future<void> settle(WidgetTester tester) async {
    for (var i = 0; i < 5; i++) {
      await tester.idle();
      await tester.pump(const Duration(milliseconds: 200));
    }
    // Thumbnails cannot load here
    tester.takeException();
  }

  Future<void> openViewer(WidgetTester tester, _Library library, {int index = 0}) async {
    final timeline = TimelineService((
      assetSource: (offset, count) async => library.tiles.skip(offset).take(count).toList(),
      bucketSource: () => library.buckets.stream,
      origin: TimelineOrigin.main,
    ));
    library.reload();
    await tester.idle();
    container = ProviderContainer(
      overrides: [
        ...context.overrides,
        timelineServiceProvider.overrideWithValue(timeline),
        stackChildrenNotifier.overrideWith(() => _LibraryStacks(library)),
        assetServiceProvider.overrideWithValue(assetService),
        lightroomExportTimesProvider.overrideWith((ref, asset) async => const {}),
      ],
    );
    addTearDown(container.dispose);
    addTearDown(timeline.dispose);
    container.read(assetViewerProvider.notifier).setAsset(library.tiles[index]);

    await tester.pumpWidget(
      UncontrolledProviderScope(
        container: container,
        child: EasyLocalization(
          supportedLocales: locales.values.toList(),
          path: translationsPath,
          startLocale: locales.values.first,
          fallbackLocale: locales.values.first,
          saveLocale: false,
          useFallbackTranslations: true,
          assetLoader: const CodegenLoader(),
          child: Builder(
            builder: (context) => MaterialApp(
              localizationsDelegates: context.localizationDelegates,
              supportedLocales: context.supportedLocales,
              locale: context.locale,
              home: Material(child: AssetViewer(initialIndex: index)),
            ),
          ),
        ),
      ),
    );
    await settle(tester);
  }

  Future<void> pick(WidgetTester tester, BaseAsset member) async {
    await tester.tap(find.byKey(ValueKey(member.heroTag)));
    await settle(tester);
  }

  /// The photo drawn, and the one the viewer's buttons act on.
  void expectOnScreen(WidgetTester tester, BaseAsset asset) {
    final drawn = tester.widget<AssetTurner>(find.byType(AssetTurner)).asset;
    final current = container.read(assetViewerProvider).currentAsset;
    expect((drawn: drawn.name, current: current?.name), (drawn: asset.name, current: asset.name));
  }

  Future<void> reload(WidgetTester tester, _Library library) async {
    library.reload();
    await settle(tester);
  }

  final jpg = LocalAssetFactory.create(name: 'PXL_1.RAW-01.COVER.jpg');
  final raw = LocalAssetFactory.create(name: 'PXL_1.RAW-02.ORIGINAL.dng');
  final other = LocalAssetFactory.create(name: 'other.jpg');

  testWidgets('a RAW picked from a shot on the phone stays when the timeline reloads', (tester) async {
    final library = _Library(
      [jpg],
      {
        jpg.id: [jpg, raw],
      },
    );
    await openViewer(tester, library);
    await pick(tester, raw);
    expectOnScreen(tester, raw);

    await reload(tester, library);

    expectOnScreen(tester, raw);
  });

  testWidgets('a RAW picked from a server stack stays when the timeline reloads', (tester) async {
    final cover = RemoteAssetFactory.create(name: 'a.jpg', stackId: 'stack');
    final original = RemoteAssetFactory.create(name: 'a.dng', stackId: 'stack');
    final library = _Library(
      [cover],
      {
        cover.id: [cover, original],
      },
    );
    await openViewer(tester, library);
    await pick(tester, original);

    await reload(tester, library);

    expectOnScreen(tester, original);
  });

  testWidgets('a picked RAW stays when a newer photo moves its stack along the timeline', (tester) async {
    final library = _Library(
      [jpg, other],
      {
        jpg.id: [jpg, raw],
      },
    );
    await openViewer(tester, library);
    await pick(tester, raw);

    library.tiles = [LocalAssetFactory.create(name: 'new.jpg'), jpg, other];
    await reload(tester, library);

    expectOnScreen(tester, raw);
  });

  testWidgets('a picked RAW stays when a new export becomes the tile of its stack', (tester) async {
    final export = LocalAssetFactory.create(name: 'export.jpg');
    final library = _Library(
      [jpg],
      {
        jpg.id: [jpg, raw],
      },
    );
    await openViewer(tester, library);
    await pick(tester, raw);

    library
      ..tiles = [export]
      ..stacks = {
        export.id: [export, jpg, raw],
      };
    await reload(tester, library);

    expectOnScreen(tester, raw);
  });

  testWidgets('the tile is shown once the picked RAW is deleted', (tester) async {
    final library = _Library(
      [jpg],
      {
        jpg.id: [jpg, raw],
      },
    );
    await openViewer(tester, library);
    await pick(tester, raw);

    library.stacks = {};
    await reload(tester, library);

    expectOnScreen(tester, jpg);
  });

  testWidgets('a picked RAW stays when its shot becomes a server stack', (tester) async {
    final cover = RemoteAssetFactory.create(name: 'a.jpg');
    final original = RemoteAssetFactory.create(name: 'a.dng');
    final library = _Library(
      [cover],
      {
        cover.id: [cover, original],
      },
    );
    await openViewer(tester, library);
    await pick(tester, original);

    final stackedCover = cover.copyWith(stackId: 'stack');
    library
      ..tiles = [stackedCover]
      ..stacks = {
        cover.id: [stackedCover, original.copyWith(stackId: 'stack')],
      };
    await reload(tester, library);

    expectOnScreen(tester, original);
  });

  testWidgets('a picked RAW stays drawn while the stack of its changed tile loads', (tester) async {
    final library = _Library(
      [jpg],
      {
        jpg.id: [jpg, raw],
      },
    );
    await openViewer(tester, library);
    await pick(tester, raw);

    final hashed = jpg.copyWith(checksum: 'hash');
    final loading = Completer<void>();
    library
      ..tiles = [hashed]
      ..stacks = {
        jpg.id: [hashed, raw],
      }
      ..loading = loading.future;
    await reload(tester, library);
    expectOnScreen(tester, raw);

    loading.complete();
    await settle(tester);
    expectOnScreen(tester, raw);
  });

  testWidgets('the next photo shows its tile while swiped to from a picked RAW', (tester) async {
    final nextRaw = LocalAssetFactory.create(name: 'next.dng');
    final library = _Library(
      [jpg, other],
      {
        jpg.id: [jpg, raw],
        other.id: [other, nextRaw],
      },
    );
    await openViewer(tester, library);
    await pick(tester, raw);

    final swipe = await tester.startGesture(const Offset(600, 200));
    for (var i = 0; i < 10; i++) {
      await swipe.moveBy(const Offset(-30, 0));
      await tester.pump(const Duration(milliseconds: 16));
    }
    await settle(tester);
    final drawn = tester.widgetList<AssetTurner>(find.byType(AssetTurner)).map((turner) => turner.asset.name);
    expect(drawn, unorderedEquals([raw.name, other.name]));

    await swipe.moveBy(const Offset(-250, 0));
    await swipe.up();
    await settle(tester);
    await settle(tester);
    expectOnScreen(tester, other);
  });
}
