import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/services/local_sync.service.dart';
import 'package:immich_mobile/domain/utils/export_arrival.dart';
import 'package:immich_mobile/infrastructure/repositories/lightroom_album_files.dart';
import 'package:immich_mobile/providers/infrastructure/db.provider.dart';
import 'package:immich_mobile/providers/infrastructure/personal_settings.provider.dart';

/// Lightroom exports that a resume has just found.
///
/// [tiles] are the local ids whose timeline tile has yet to settle in; [chip] are the exports the chip announces,
/// newest first, empty once it has been shown.
typedef ExportArrivals = ({Set<String> tiles, List<LocalAsset> chip});

final exportArrivalsProvider = StateNotifierProvider<ExportArrivalsNotifier, ExportArrivals>(
  (ref) => ExportArrivalsNotifier(ref),
);

class ExportArrivalsNotifier extends StateNotifier<ExportArrivals> {
  final Ref _ref;
  final _settled = <String>{};

  ExportArrivalsNotifier(this._ref) : super((tiles: const {}, chip: const []));

  /// Runs [sync] and announces the Lightroom exports it adds, as far as [resumeExportSync] allows.
  Future<void> watch(Future<void> Function() sync) async {
    switch (resumeExportSync(_ref.read(personalSettingsProvider))) {
      case .none:
        return;
      case .sync:
        return sync();
      case .syncAndCue:
        break;
    }

    final repository = _ref.read(driftProvider).localAlbumRepository;
    final known = {for (final file in await repository.lightroomAlbumFiles()) file.id};
    await sync();
    final after = await repository.lightroomAlbumFiles();

    final arrived = justArrivedExports(
      after.map(
        (file) => (id: file.id, name: file.name, albumNames: const [lightroomExportAlbumName], addedAt: file.updatedAt),
      ),
      known: known,
      now: DateTime.now(),
    );
    if (arrived.isEmpty || !mounted) {
      return;
    }

    final byId = {for (final file in after) file.id: file};
    announce([for (final id in arrived) byId[id]!]);
  }

  /// Cues [exports], newest first, as just arrived.
  void announce(List<LocalAsset> exports) {
    state = (tiles: {...state.tiles, for (final export in exports) export.id}, chip: exports);
  }

  /// Whether the tile of [id] has started to settle in, by any widget showing it.
  bool hasSettled(String id) => _settled.contains(id);

  void startSettling(String id) => _settled.add(id);

  /// The tile of [id] has gone from the screen, so it is drawn plainly from now on.
  void tileGone(String id) {
    if (_settled.contains(id) && state.tiles.contains(id)) {
      state = (tiles: {...state.tiles}..remove(id), chip: state.chip);
    }
  }

  void chipShown(List<LocalAsset> chip) {
    if (identical(state.chip, chip)) {
      state = (tiles: state.tiles, chip: const []);
    }
  }
}
