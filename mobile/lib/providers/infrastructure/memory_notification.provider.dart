import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/services/memory.service.dart';
import 'package:immich_mobile/domain/services/memory_notification.service.dart';
import 'package:immich_mobile/generated/translations.g.dart';
import 'package:immich_mobile/infrastructure/repositories/memory_cover.repository.dart';
import 'package:immich_mobile/infrastructure/repositories/memory_notification.repository.dart';
import 'package:immich_mobile/infrastructure/repositories/memory_notification_state.repository.dart';
import 'package:immich_mobile/infrastructure/repositories/network.repository.dart';
import 'package:immich_mobile/presentation/widgets/memory/memory_title.widget.dart';
import 'package:immich_mobile/providers/infrastructure/db.provider.dart';
import 'package:immich_mobile/providers/user.provider.dart';
import 'package:path_provider/path_provider.dart';

final memoryNotificationRepositoryProvider = Provider(
  (_) => MemoryNotificationRepository(FlutterLocalNotificationsPlugin()),
);

final memoryNotificationServiceProvider = Provider((ref) {
  final db = ref.watch(driftProvider);
  return MemoryNotificationService(
    memories: MemoryService(db.memoryRepository),
    metadata: db.userMetadataRepository,
    notifications: ref.watch(memoryNotificationRepositoryProvider),
    state: MemoryNotificationStateRepository(db),
    covers: MemoryCoverRepository(() => NetworkRepository.client, getApplicationSupportDirectory),
    userId: () => ref.read(currentUserProvider)?.id,
    titleOf: (memory) => getMemoryTitle(StaticTranslations.instance, memory, asset: memory.cover),
  );
});
