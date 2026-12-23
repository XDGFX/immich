import 'dart:async';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/darkroom.model.dart';
import 'package:immich_mobile/domain/services/lightroom.service.dart';
import 'package:immich_mobile/generated/translations.g.dart';
import 'package:immich_mobile/providers/darkroom.provider.dart';
import 'package:immich_mobile/providers/infrastructure/lightroom.provider.dart';
import 'package:immich_mobile/providers/infrastructure/toast.provider.dart';
import 'package:immich_mobile/repositories/asset_media.repository.dart';
import 'package:immich_mobile/utils/error_handler.dart';

typedef _Download = ({BaseAsset asset, String remoteId});

/// Sends the originals of [shots] to Lightroom in one go, downloading first any that are only on the server.
Future<void> sendShotsToLightroom(
  BuildContext context,
  WidgetRef ref, {
  required DarkroomController controller,
  required List<DarkroomShot> shots,
}) async {
  if (shots.isEmpty) {
    return;
  }
  final service = ref.read(lightroomServiceProvider);
  final mediaRepository = ref.read(assetMediaRepositoryProvider);
  final toastService = ref.read(toastServiceProvider);

  try {
    final originals = [for (final shot in shots) shot.original.asset];
    final deviceIds = await service.deviceCopies(originals);

    final mediaIds = <String>[];
    final downloads = <_Download>[];
    final sendable = <DarkroomShot>[];
    var missing = 0;
    for (final (index, shot) in shots.indexed) {
      final deviceId = deviceIds[index];
      final remoteId = shot.original.asset.remoteId;
      if (deviceId != null) {
        mediaIds.add(deviceId);
      } else if (remoteId != null) {
        downloads.add((asset: shot.original.asset, remoteId: remoteId));
      } else {
        missing++;
        continue;
      }
      sendable.add(shot);
    }

    if (downloads.isNotEmpty && !await service.hasNetwork()) {
      await toastService.error('${downloads.length} originals are not on this phone, and there is no network');
      return;
    }

    var cachedPaths = const <String>[];
    if (downloads.isNotEmpty) {
      if (!context.mounted) {
        return;
      }
      final files = await showDialog<List<File>>(
        context: context,
        barrierDismissible: false,
        builder: (_) => _DownloadDialog(downloads: downloads, repository: mediaRepository),
      );
      if (files == null) {
        return;
      }
      cachedPaths = [for (final file in files) file.path];
    }

    final outcome = await service.send(mediaIds: mediaIds, cachedPaths: cachedPaths);
    switch (outcome) {
      case LightroomOutcome.opened:
        await controller.markSent(sendable);
        if (missing > 0) {
          await toastService.error('$missing originals could not be found');
        }
      case LightroomOutcome.notInstalled:
        await toastService.error('Lightroom is not installed');
      case LightroomOutcome.fileMissing:
        await toastService.error('An original is no longer on this phone');
      case LightroomOutcome.noNetwork || LightroomOutcome.downloadFailed:
        await toastService.error('Could not download the originals');
    }
  } catch (error, stack) {
    handleError(error, stack: stack, description: 'Failed to send the shoot to Lightroom');
  }
}

class _DownloadDialog extends StatefulWidget {
  final List<_Download> downloads;
  final AssetMediaRepository repository;

  const _DownloadDialog({required this.downloads, required this.repository});

  @override
  State<_DownloadDialog> createState() => _DownloadDialogState();
}

class _DownloadDialogState extends State<_DownloadDialog> {
  final _cancel = Completer<void>();
  final _progress = ValueNotifier<double?>(null);
  int _current = 0;
  bool _closed = false;
  bool _failed = false;

  @override
  void initState() {
    super.initState();
    unawaited(_run());
  }

  @override
  void dispose() {
    _progress.dispose();
    super.dispose();
  }

  Future<void> _run() async {
    final files = <File>[];
    final count = widget.downloads.length;
    for (final (index, download) in widget.downloads.indexed) {
      if (_cancel.isCompleted) {
        return;
      }
      if (mounted) {
        setState(() => _current = index);
      }
      File? file;
      try {
        file = await widget.repository.downloadOriginalToCache(
          download.asset,
          download.remoteId,
          cancelCompleter: _cancel,
          onProgress: (value) {
            if (!_closed) {
              _progress.value = (index + value.clamp(0.0, 1.0)) / count;
            }
          },
        );
      } catch (_) {
        file = null;
      }
      if (file == null) {
        if (!_cancel.isCompleted && mounted) {
          setState(() => _failed = true);
        }
        return;
      }
      files.add(file);
    }
    _close(files);
  }

  void _close([List<File>? files]) {
    if (_closed || !mounted) {
      return;
    }
    _closed = true;
    Navigator.of(context).pop(files);
  }

  void _stop() {
    if (!_cancel.isCompleted) {
      _cancel.complete();
    }
    _close();
  }

  @override
  Widget build(BuildContext context) {
    final count = widget.downloads.length;
    return PopScope(
      canPop: false,
      child: AlertDialog(
        title: Text(_failed ? 'Download failed' : 'Downloading originals'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              _failed
                  ? 'Could not download original ${_current + 1} of $count. Nothing was sent.'
                  : '${_current + 1} of $count from the server, then on to Lightroom',
            ),
            const SizedBox(height: 12),
            if (!_failed)
              SizedBox(
                width: 240,
                child: ValueListenableBuilder<double?>(
                  valueListenable: _progress,
                  builder: (context, value, _) => LinearProgressIndicator(value: value, minHeight: 8.0),
                ),
              ),
          ],
        ),
        actions: [TextButton(onPressed: _stop, child: Text(_failed ? 'Close' : context.t.cancel))],
      ),
    );
  }
}
