import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/personal_setting.model.dart';
import 'package:immich_mobile/domain/models/timeline.model.dart';
import 'package:immich_mobile/domain/services/timeline.service.dart';
import 'package:immich_mobile/domain/services/timeline_snapshot.service.dart';
import 'package:immich_mobile/infrastructure/repositories/timeline.repository.dart';
import 'package:immich_mobile/providers/infrastructure/personal_settings.provider.dart';
import 'package:immich_mobile/providers/infrastructure/timeline.provider.dart';
import 'package:mocktail/mocktail.dart';

import '../../infrastructure/repository.mock.dart';

class _MockTimelineFactory extends Mock implements TimelineFactory {}

class _MockTimelineRepository extends Mock implements TimelineRepository {}

TimelineService _service() => TimelineService((
  assetSource: (_, _) async => const <BaseAsset>[],
  bucketSource: () => const Stream<List<Bucket>>.empty(),
  origin: TimelineOrigin.main,
));

void main() {
  setUpAll(() => registerFallbackValue(TimelineOrigin.main));

  test('the main timeline makes no query until it knows whose photos it shows', () async {
    final users = StreamController<List<String>>();
    addTearDown(users.close);
    final pending = _service();
    final main = _service();
    final factory = _MockTimelineFactory();
    when(() => factory.pending(any())).thenReturn(pending);
    when(
      () => factory.main(
        any(),
        snapshots: any(named: 'snapshots'),
        snapshotKey: any(named: 'snapshotKey'),
      ),
    ).thenReturn(main);

    final container = ProviderContainer(
      overrides: [
        timelineUsersProvider.overrideWith((ref) => users.stream),
        timelineFactoryProvider.overrideWithValue(factory),
        timelineSnapshotServiceProvider.overrideWithValue(
          TimelineSnapshotService(read: () async => null, write: (_) async {}),
        ),
        personalSettingsProvider.overrideWithValue(const PersonalSettings()),
      ],
    );
    addTearDown(container.dispose);
    container.listen(timelineServiceProvider, (_, _) {});

    expect(container.read(timelineServiceProvider), same(pending));
    verifyNever(
      () => factory.main(
        any(),
        snapshots: any(named: 'snapshots'),
        snapshotKey: any(named: 'snapshotKey'),
      ),
    );

    users.add(['partner', 'me']);
    await container.read(timelineUsersProvider.future);

    expect(container.read(timelineServiceProvider), same(main));
    verify(
      () => factory.main(
        ['partner', 'me'],
        snapshots: any(named: 'snapshots'),
        snapshotKey: any(named: 'snapshotKey'),
      ),
    ).called(1);
  });

  test('a pending timeline never reports buckets, so it shows as loading', () async {
    final pending = TimelineFactory(
      timelineRepository: _MockTimelineRepository(),
      settingsRepository: MockSettingsRepository(),
    ).pending(TimelineOrigin.main);
    addTearDown(pending.dispose);

    final emitted = <List<Bucket>>[];
    final subscription = pending.watchBuckets().listen(emitted.add);
    addTearDown(subscription.cancel);
    await pumpEventQueue();

    expect(emitted, isEmpty);
    expect(pending.origin, TimelineOrigin.main);
  });
}
