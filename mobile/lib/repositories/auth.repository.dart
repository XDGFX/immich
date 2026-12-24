import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/data/db/main/database.dart';
import 'package:immich_mobile/extensions/platform_extensions.dart';
import 'package:immich_mobile/infrastructure/repositories/settings.repository.dart';
import 'package:immich_mobile/infrastructure/repositories/sync_stream.repository.dart';
import 'package:immich_mobile/infrastructure/repositories/timeline_snapshot.repository.dart';
import 'package:immich_mobile/models/auth/auxilary_endpoint.model.dart';
import 'package:immich_mobile/platform/thumbnail_store_api.g.dart';
import 'package:immich_mobile/providers/infrastructure/db.provider.dart';
import 'package:immich_mobile/providers/infrastructure/platform.provider.dart';
import 'package:immich_mobile/providers/infrastructure/settings.provider.dart';
import 'package:immich_mobile/providers/infrastructure/timeline.provider.dart';

final authRepositoryProvider = Provider<AuthRepository>(
  (ref) => AuthRepository(
    ref.watch(driftProvider),
    ref.watch(settingsProvider),
    ref.watch(timelineSnapshotRepositoryProvider),
    CurrentPlatform.isAndroid ? ref.watch(thumbnailStoreApiProvider) : null,
  ),
);

class AuthRepository {
  final Drift _drift;
  final SettingsRepository _settings;
  final TimelineSnapshotRepository _timelineSnapshot;
  final ThumbnailStoreApi? _thumbnailStore;

  const AuthRepository(this._drift, this._settings, this._timelineSnapshot, this._thumbnailStore);

  Future<void> clearLocalData() async {
    await Future.wait([SyncStreamRepository(_drift).reset(), _timelineSnapshot.delete(), ?_thumbnailStore?.clear()]);
  }

  bool getEndpointSwitchingFeature() {
    return _settings.appConfig.network.autoEndpointSwitching;
  }

  String? getPreferredWifiName() {
    return _settings.appConfig.network.preferredWifiName;
  }

  String? getLocalEndpoint() {
    return _settings.appConfig.network.localEndpoint;
  }

  List<AuxilaryEndpoint> getExternalEndpointList() {
    return _settings.appConfig.network.externalEndpointList
        .map((url) => AuxilaryEndpoint(url: url, status: .valid))
        .toList();
  }
}
