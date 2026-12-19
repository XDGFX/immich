import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/services/lightroom.service.dart';
import 'package:immich_mobile/infrastructure/repositories/lightroom.repository.dart';
import 'package:immich_mobile/platform/lightroom_api.g.dart';
import 'package:immich_mobile/providers/infrastructure/asset.provider.dart';
import 'package:immich_mobile/providers/infrastructure/db.provider.dart';
import 'package:immich_mobile/providers/infrastructure/platform.provider.dart';

final lightroomServiceProvider = Provider(
  (ref) => LightroomService(
    ref.watch(assetServiceProvider),
    LightroomRepository(ref.watch(driftProvider), LightroomApi()),
    ref.watch(connectivityApiProvider),
  ),
);
