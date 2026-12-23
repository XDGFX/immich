import 'package:flutter/material.dart';
import 'package:immich_mobile/domain/models/darkroom.model.dart';
import 'package:immich_mobile/domain/utils/darkroom.dart';
import 'package:immich_mobile/presentation/widgets/images/image_provider.dart';

/// Shows a shot's newest Lightroom export beside the original that a send hands over.
Future<void> showDarkroomCompare(BuildContext context, DarkroomShot shot) {
  final export = shot.newestExport;
  if (export == null) {
    return Future.value();
  }
  return showModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    useSafeArea: true,
    builder: (context) => _Compare(shot: shot, export: export),
  );
}

class _Compare extends StatelessWidget {
  final DarkroomShot shot;
  final DarkroomFile export;

  const _Compare({required this.shot, required this.export});

  @override
  Widget build(BuildContext context) {
    final textTheme = Theme.of(context).textTheme;
    final kind = darkroomKindLabel(shot) ?? 'RAW';
    final takenAt = TimeOfDay.fromDateTime(shot.takenAt.toLocal()).format(context);

    return SafeArea(
      child: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(16, 8, 16, 16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          mainAxisSize: MainAxisSize.min,
          children: [
            Text('Already edited', style: textTheme.titleMedium),
            const SizedBox(height: 4),
            Text(
              'The original is what goes to Lightroom. This is your last export of it.',
              style: textTheme.bodyMedium,
            ),
            const SizedBox(height: 12),
            _Figure(file: export, caption: 'Your Lightroom export'),
            const SizedBox(height: 12),
            _Figure(file: shot.original, caption: '$kind original · $takenAt · this is what gets sent'),
            const SizedBox(height: 8),
            Align(
              alignment: Alignment.centerRight,
              child: TextButton(onPressed: () => Navigator.of(context).pop(), child: const Text('Close')),
            ),
          ],
        ),
      ),
    );
  }
}

class _Figure extends StatelessWidget {
  final DarkroomFile file;
  final String caption;

  const _Figure({required this.file, required this.caption});

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.start,
    children: [
      ColoredBox(
        color: Colors.black,
        child: AspectRatio(
          aspectRatio: 3 / 2,
          child: Image(
            image: getFullImageProvider(file.asset, previewOnly: true),
            fit: BoxFit.contain,
            errorBuilder: (_, _, _) => const Center(child: Icon(Icons.broken_image_outlined)),
          ),
        ),
      ),
      const SizedBox(height: 4),
      Text(caption, style: Theme.of(context).textTheme.bodySmall),
    ],
  );
}
