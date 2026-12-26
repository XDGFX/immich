import 'dart:async';
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:immich_mobile/generated/translations.g.dart';

/// Shows the progress of the download [start] begins, until it ends or the user cancels it.
Future<({File? file, bool cancelled})> downloadWithDialog(
  BuildContext context,
  Future<File?> Function(Completer<void> cancel, void Function(double progress) onProgress) start,
) async {
  final cancel = Completer<void>();
  final progress = ValueNotifier<double?>(null);
  final download = start(cancel, (value) => progress.value = value);

  final file = await showDialog<File>(
    context: context,
    barrierDismissible: false,
    useRootNavigator: false,
    builder: (_) => _DownloadDialog(download: download, progress: progress, onCancel: cancel.complete),
  );
  progress.dispose();

  return (file: file, cancelled: cancel.isCompleted);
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
