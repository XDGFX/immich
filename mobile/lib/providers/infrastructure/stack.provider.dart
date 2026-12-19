import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/infrastructure/repositories/stack.repository.dart';
import 'package:immich_mobile/providers/api.provider.dart';
import 'package:immich_mobile/providers/infrastructure/db.provider.dart';

final stackRepositoryProvider = Provider(
  (ref) => StackRepository(ref.watch(driftProvider), ref.watch(apiServiceProvider).stacksApi),
);

final stackPrimaryAssetIdProvider = StreamProvider.autoDispose.family<String?, String>(
  (ref, stackId) => ref.watch(stackRepositoryProvider).watchPrimaryAssetId(stackId),
);
