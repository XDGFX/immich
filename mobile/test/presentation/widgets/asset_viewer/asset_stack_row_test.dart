import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/domain/services/timeline.service.dart';
import 'package:immich_mobile/domain/utils/stack_labels.dart';
import 'package:immich_mobile/presentation/widgets/asset_viewer/asset_stack.widget.dart';
import 'package:immich_mobile/providers/infrastructure/timeline.provider.dart';

import '../../../unit/factories/remote_asset_factory.dart';
import '../../../unit/presentation/presentation_context.dart';

const _names = [
  'PXL_20250101_120000000.RAW-01.COVER.jpg',
  'PXL_20250101_120000000.RAW-02.ORIGINAL.dng',
  'PXL_20250101_120000000.RAW-02.ORIGINAL.jpg',
  'PXL_20250101_120000000.RAW-02.ORIGINAL (1).jpg',
];

void main() {
  late PresentationContext context;

  setUp(() async {
    context = await PresentationContext.create();
  });

  tearDown(() async {
    await context.dispose();
  });

  testWidgets('every thumbnail of the strip says what its file is', (tester) async {
    final stack = [for (final name in _names) RemoteAssetFactory.create(name: name, stackId: 'stack')];
    final timeline = TimelineService((
      assetSource: (_, _) async => [],
      bucketSource: () => const Stream.empty(),
      origin: TimelineOrigin.main,
    ));
    addTearDown(timeline.dispose);

    await tester.pumpTestWidget(
      context,
      AssetStackRow(stack: stack),
      overrides: [timelineServiceProvider.overrideWithValue(timeline)],
      expectSettle: false,
    );

    final labels = stackLabels(_names);
    expect(labels.toSet(), hasLength(_names.length));
    for (final label in labels) {
      expect(find.text(label), findsOneWidget);
    }
  });
}
