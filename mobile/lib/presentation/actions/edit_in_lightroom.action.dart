import 'dart:async';
import 'dart:io';

import 'package:collection/collection.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/services/lightroom.service.dart';
import 'package:immich_mobile/generated/translations.g.dart';
import 'package:immich_mobile/presentation/actions/action.dart';
import 'package:immich_mobile/presentation/actions/open_darkroom.action.dart';
import 'package:immich_mobile/providers/infrastructure/lightroom.provider.dart';
import 'package:immich_mobile/providers/infrastructure/personal_settings.provider.dart';
import 'package:immich_mobile/providers/infrastructure/toast.provider.dart';
import 'package:immich_mobile/repositories/asset_media.repository.dart';
import 'package:immich_mobile/utils/error_handler.dart';

class EditInLightroomAction extends AssetActionBuilder {
  const EditInLightroomAction({required super.source});

  @override
  ActionItem? create(BuildContext context, WidgetRef ref) {
    final isImage = ref.watch(assetsActionProvider(source).select((assets) => assets.singleOrNull?.isImage ?? false));
    if (!isImage) {
      return null;
    }

    final darkroom = ref.watch(personalSettingsProvider)[.darkroom]
        ? OpenDarkroomAction(source: source).create(context, ref)
        : null;

    return .new(
      icon: Icons.tune,
      label: 'Edit in LR',
      onAction: () => _open(context, ref),
      onSecondaryAction: darkroom?.onAction,
    );
  }

  Future<void> _open(BuildContext context, WidgetRef ref) async {
    final shown = ref.read(assetsActionProvider(source)).singleOrNull;
    if (shown == null) {
      return;
    }

    final service = ref.read(lightroomServiceProvider);
    final mediaRepository = ref.read(assetMediaRepositoryProvider);
    final toastService = ref.read(toastServiceProvider);

    try {
      var cancelled = false;
      final outcome = await service.open(
        shown,
        download: (target, remoteId) async {
          if (!context.mounted) {
            cancelled = true;
            return null;
          }
          final download = await _download(context, mediaRepository, target, remoteId);
          cancelled = download.cancelled;
          return download.file;
        },
      );

      switch (outcome) {
        case LightroomOutcome.opened:
          break;
        case LightroomOutcome.notInstalled:
          await toastService.error('Lightroom is not installed');
        case LightroomOutcome.fileMissing:
          await toastService.error('The original is not available');
        case LightroomOutcome.noNetwork:
          await toastService.error('The file is not on this phone, and there is no network to download it');
        case LightroomOutcome.downloadFailed:
          if (!cancelled) {
            await toastService.error('Could not download the original');
          }
      }
    } catch (error, stack) {
      handleError(error, stack: stack, description: 'Failed to open the asset in Lightroom');
    }
  }

  Future<({File? file, bool cancelled})> _download(
    BuildContext context,
    AssetMediaRepository mediaRepository,
    BaseAsset target,
    String remoteId,
  ) async {
    final cancel = Completer<void>();
    final progress = ValueNotifier<double?>(null);
    final download = mediaRepository.downloadOriginalToCache(
      target,
      remoteId,
      cancelCompleter: cancel,
      onProgress: (value) => progress.value = value,
    );

    final file = await showDialog<File>(
      context: context,
      barrierDismissible: false,
      useRootNavigator: false,
      builder: (_) => _DownloadDialog(download: download, progress: progress, onCancel: cancel.complete),
    );
    progress.dispose();

    return (file: file, cancelled: cancel.isCompleted);
  }
}

class _DownloadDialog extends StatefulWidget {
  final Future<File?> download;
  final ValueListenable<double?> progress;
  final VoidCallback onCancel;

  const _DownloadDialog({required this.download, required this.progress, required this.onCancel});

  @override
  State<_DownloadDialog> createState() => _DownloadDialogState();
}

class _DownloadDialogState extends State<_DownloadDialog> {
  // The dialog stays mounted while it animates out, so a download ending then must not pop a second route.
  bool _closed = false;

  @override
  void initState() {
    super.initState();
    unawaited(widget.download.then<void>(_close, onError: (_) => _close()));
  }

  void _close([File? file]) {
    if (_closed || !mounted) {
      return;
    }
    _closed = true;
    Navigator.of(context).pop(file);
  }

  void _cancel() {
    if (_closed) {
      return;
    }
    widget.onCancel();
    _close();
  }

  @override
  Widget build(BuildContext context) {
    return PopScope(
      canPop: false,
      child: AlertDialog(
        content: Column(
          mainAxisSize: .min,
          children: [
            Container(margin: const .only(bottom: 12), child: const Text('Downloading the original')),
            SizedBox(
              width: 240,
              child: ValueListenableBuilder<double?>(
                valueListenable: widget.progress,
                builder: (context, value, _) => LinearProgressIndicator(value: value, minHeight: 8.0),
              ),
            ),
          ],
        ),
        actions: [TextButton(onPressed: _cancel, child: Text(context.t.cancel))],
      ),
    );
  }
}
