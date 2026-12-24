import 'package:collection/collection.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/personal_setting.model.dart';
import 'package:immich_mobile/domain/services/timeline.service.dart';
import 'package:immich_mobile/domain/services/timeline_snapshot.service.dart';
import 'package:immich_mobile/domain/utils/asset_groups.dart';
import 'package:immich_mobile/infrastructure/repositories/personal_settings.repository.dart';
import 'package:immich_mobile/infrastructure/repositories/timeline_snapshot.repository.dart';
import 'package:immich_mobile/presentation/widgets/timeline/timeline.state.dart';
import 'package:immich_mobile/providers/infrastructure/db.provider.dart';
import 'package:immich_mobile/providers/infrastructure/personal_settings.provider.dart';
import 'package:immich_mobile/providers/infrastructure/settings.provider.dart';
import 'package:immich_mobile/providers/user.provider.dart';

final timelineArgsProvider = Provider.autoDispose<TimelineArgs>(
  (ref) => throw UnimplementedError('Will be overridden through a ProviderScope.'),
);

final timelineServiceProvider = Provider<TimelineService>(
  (ref) {
    final timelineUsers = ref.watch(timelineUsersProvider);
    ref.watch(mainTimelineQuerySettings);
    final factory = ref.watch(timelineFactoryProvider);
    // Querying before the users are known would run the bucket query twice and flash a partial timeline
    final users = timelineUsers.valueOrNull ?? [];
    final settings = PersonalSettingsRepository.current;
    final timelineService = timelineUsers.hasValue || timelineUsers.hasError
        ? factory.main(
            users,
            snapshots: ref.watch(timelineSnapshotServiceProvider),
            snapshotKey: [
              ...([...users]..sort()),
              settings[PersonalSetting.stackRawWithJpg],
              settings[PersonalSetting.stackLightroomExports],
            ].join('|'),
          )
        : factory.pending(TimelineOrigin.main);
    ref.onDispose(timelineService.dispose);
    return timelineService;
  },
  // Empty dependencies to inform the framework that this provider
  // might be used in a ProviderScope
  dependencies: const [],
);

/// Set over a grid whose tiles each stand for a group of photos: the groups, and the timeline of every photo in them.
typedef GroupedTimeline = ({TimelineService everyPhoto, AssetGroups Function() groups});

final groupedTimelineProvider = Provider<GroupedTimeline?>((_) => null, dependencies: const []);

final timelineSnapshotRepositoryProvider = Provider<TimelineSnapshotRepository>(
  (_) => const TimelineSnapshotRepository(),
);

final timelineSnapshotServiceProvider = Provider<TimelineSnapshotService>((ref) {
  final repository = ref.watch(timelineSnapshotRepositoryProvider);
  return TimelineSnapshotService(read: repository.read, write: repository.write);
});

final timelineFactoryProvider = Provider<TimelineFactory>(
  (ref) => TimelineFactory(
    timelineRepository: ref.watch(driftProvider).timelineRepository,
    settingsRepository: ref.watch(settingsProvider),
  ),
);

final timelineUsersProvider = StreamProvider<List<String>>((ref) {
  final currentUserId = ref.watch(currentUserProvider.select((u) => u?.id));
  if (currentUserId == null) {
    return Stream.value([]);
  }

  // Drift re-emits a fresh but content-identical list on unrelated table updates,
  // which would dispose and rebuild the timeline service mid-load
  return ref
      .watch(driftProvider)
      .timelineRepository
      .watchTimelineUserIds(currentUserId)
      .distinct(const ListEquality<String>().equals);
});
