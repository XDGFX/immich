import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/services/darkroom.service.dart';
import 'package:immich_mobile/infrastructure/repositories/darkroom.repository.dart';
import 'package:immich_mobile/providers/infrastructure/album.provider.dart';
import 'package:immich_mobile/providers/infrastructure/db.provider.dart';

final darkroomServiceProvider = Provider(
  (ref) => DarkroomService(DarkroomRepository(ref.watch(driftProvider)), ref.watch(remoteAlbumServiceProvider)),
);
