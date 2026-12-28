import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/services/timeline.service.dart';
import 'package:immich_mobile/domain/utils/stack_labels.dart';
import 'package:immich_mobile/presentation/widgets/asset_viewer/asset_stack.provider.dart';
import 'package:immich_mobile/presentation/widgets/asset_viewer/asset_stack.widget.dart';
import 'package:immich_mobile/providers/infrastructure/timeline.provider.dart';

import '../../../unit/factories/remote_asset_factory.dart';
import '../../../unit/presentation/presentation_context.dart';

void main() {
  late PresentationContext context;

  setUp(() async {
    context = await PresentationContext.create();
  });

  tearDown(() async {
    await context.dispose();
  });

  testWidgets('the strip labels the files Lightroom exported as edits, by what the phone says wrote them', (
    tester,
  ) async {
    final cover = RemoteAssetFactory.create(name: 'P1000123.jpg', stackId: 'stack');
    final raw = RemoteAssetFactory.create(name: 'P1000123.RW2', stackId: 'stack');
    final export = RemoteAssetFactory.create(name: 'P1000123-Edit.jpg', stackId: 'stack');
    final secondExport = RemoteAssetFactory.create(name: 'P1000123-Edit-2.jpg', stackId: 'stack');
    final stack = [cover, raw, export, secondExport];
    final timeline = TimelineService((
      assetSource: (_, _) async => [],
      bucketSource: () => const Stream.empty(),
      origin: TimelineOrigin.main,
    ));
    addTearDown(timeline.dispose);

    await tester.pumpTestWidget(
      context,
      AssetStackRow(asset: cover, stack: stack, shown: cover),
      overrides: [
        timelineServiceProvider.overrideWithValue(timeline),
        lightroomExportTimesProvider(cover).overrideWith(
          (ref) async => <BaseAsset, DateTime>{
            export: DateTime.utc(2025, 1, 2, 9),
            secondExport: DateTime.utc(2025, 1, 2, 10),
          },
        ),
      ],
      expectSettle: false,
    );
    await tester.pump();

    for (final label in ['JPG', stackLabelRaw, stackLabelEdit, '$stackLabelEdit 2']) {
      expect(find.text(label), findsOneWidget);
    }
  });
}
