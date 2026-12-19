import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/memory.model.dart';
import 'package:immich_mobile/domain/models/timeline.model.dart';
import 'package:immich_mobile/domain/services/feature_message.service.dart';
import 'package:immich_mobile/domain/services/timeline.service.dart';
import 'package:immich_mobile/infrastructure/repositories/settings.repository.dart';
import 'package:immich_mobile/presentation/pages/dev/main_timeline.page.dart';
import 'package:immich_mobile/presentation/widgets/surface/floating_surface.widget.dart';
import 'package:immich_mobile/presentation/widgets/surface/surface_style.dart';
import 'package:immich_mobile/presentation/widgets/timeline/jump_to_date.widget.dart';
import 'package:immich_mobile/providers/backup/backup.provider.dart';
import 'package:immich_mobile/providers/feature_message.provider.dart';
import 'package:immich_mobile/providers/infrastructure/memory.provider.dart';
import 'package:immich_mobile/providers/infrastructure/timeline.provider.dart';
import 'package:immich_mobile/utils/upload_speed_calculator.dart';
import 'package:immich_mobile/widgets/common/immich_sliver_app_bar.dart';

import '../../service.mocks.dart';
import '../../unit/presentation/presentation_context.dart';

class _NoFeatureMessage extends FeatureMessageService {
  _NoFeatureMessage() : super(SettingsRepository.instance);

  @override
  bool shouldShow() => false;
}

// The timeline listens for the back button, which takes a router
class _MainTimelineOnly extends RouterDelegate<Object> with ChangeNotifier {
  @override
  Widget build(BuildContext context) => const MainTimelinePage();

  @override
  Future<bool> popRoute() async => false;

  @override
  Future<void> setNewRoutePath(Object configuration) async {}
}

void main() {
  late PresentationContext context;

  setUp(() async => context = await PresentationContext.create());

  tearDown(() async => context.dispose());

  Future<void> pumpMainTimeline(WidgetTester tester) async {
    final timeline = TimelineService((
      assetSource: (_, _) async => const <BaseAsset>[],
      bucketSource: () => Stream.value(const <Bucket>[]),
      origin: TimelineOrigin.main,
    ));
    addTearDown(timeline.dispose);
    final page = _MainTimelineOnly();
    addTearDown(page.dispose);

    await tester.pumpTestWidget(
      context,
      Router<Object>(routerDelegate: page, backButtonDispatcher: RootBackButtonDispatcher()),
      overrides: [
        timelineServiceProvider.overrideWithValue(timeline),
        memoryLaneProvider.overrideWith((ref) => const <Memory>[]),
        backupProvider.overrideWith(
          (ref) => BackupNotifier(MockForegroundUploadService(), MockBackgroundUploadService(), UploadSpeedManager()),
        ),
        featureMessageServiceProvider.overrideWithValue(_NoFeatureMessage()),
      ],
    );
  }

  testWidgets('the main timeline has the jump to date button in its app bar', (tester) async {
    await pumpMainTimeline(tester);

    expect(find.descendant(of: find.byType(SliverAppBar), matching: find.byType(JumpToDateButton)), findsOneWidget);
  });

  testWidgets('the height a timeline allows for the app bar is the bar\'s own, with the bar\'s card in the middle of '
      'it and as far from the screen\'s sides as the other floating surfaces', (tester) async {
    const statusBar = 30.0;
    tester.view.padding = FakeViewPadding(top: statusBar * tester.view.devicePixelRatio);
    addTearDown(tester.view.reset);
    await pumpMainTimeline(tester);

    final allowed = ImmichSliverAppBar.toolbarHeightOf(tester.widget(find.byType(ImmichSliverAppBar)));
    final bar = tester.getRect(find.byType(AppBar));
    final card = tester.getRect(find.descendant(of: find.byType(AppBar), matching: find.byType(FloatingSurface)));

    expect(bar.height, statusBar + allowed);
    expect(card.center.dy, statusBar + allowed / 2);
    expect(card.left, kFloatingSurfaceMargin);
    expect(card.right, bar.right - kFloatingSurfaceMargin);
  });
}
