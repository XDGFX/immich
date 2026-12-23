import 'package:flutter/material.dart';
import 'package:immich_mobile/domain/models/darkroom.model.dart';
import 'package:immich_mobile/domain/utils/darkroom.dart';
import 'package:immich_mobile/presentation/widgets/darkroom/darkroom_compare.widget.dart';
import 'package:immich_mobile/presentation/widgets/images/thumbnail.widget.dart';

const _greyscale = ColorFilter.matrix([
  0.2126, 0.7152, 0.0722, 0, 0, //
  0.2126, 0.7152, 0.0722, 0, 0, //
  0.2126, 0.7152, 0.0722, 0, 0, //
  0, 0, 0, 1, 0, //
]);

const _scrim = Color(0x99000000);

/// A shot's best original, the whole image letterboxed in a black square. A tap leaves it out or puts it back.
class DarkroomTile extends StatelessWidget {
  final DarkroomShot shot;
  final bool isIn;
  final bool isSent;
  final bool isOpened;
  final VoidCallback onTap;

  const DarkroomTile({
    super.key,
    required this.shot,
    required this.isIn,
    required this.isSent,
    required this.isOpened,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final kind = darkroomKindLabel(shot);
    final export = shot.newestExport;
    final dimmed = isIn ? 1.0 : 0.4;

    return Semantics(
      button: true,
      toggled: isIn,
      label: isIn ? 'Leave out' : 'Put back',
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: onTap,
        child: LayoutBuilder(
          builder: (context, constraints) {
            final size = constraints.maxWidth;
            return DecoratedBox(
              decoration: const BoxDecoration(color: Colors.black),
              position: DecorationPosition.background,
              child: Stack(
                fit: StackFit.expand,
                children: [
                  _Original(shot: shot, isIn: isIn),
                  if (kind != null)
                    Positioned(
                      left: 4,
                      bottom: 4,
                      child: Opacity(opacity: dimmed, child: _Label(kind)),
                    ),
                  if (isSent)
                    Positioned(
                      left: 4,
                      top: 4,
                      child: Opacity(
                        opacity: dimmed,
                        child: const Tooltip(
                          message: 'Already in Lightroom',
                          child: _Badge(child: Icon(Icons.done_all, size: 14, color: Colors.white)),
                        ),
                      ),
                    ),
                  Positioned(
                    right: 6,
                    top: 6,
                    child: _Check(isIn: isIn, color: colorScheme.primary),
                  ),
                  if (export != null)
                    Positioned(
                      right: 4,
                      bottom: 4,
                      width: size * 0.36,
                      height: size * 0.24,
                      child: Opacity(
                        opacity: dimmed,
                        child: _ExportInset(export: export, onTap: () => showDarkroomCompare(context, shot)),
                      ),
                    ),
                  if (isOpened)
                    IgnorePointer(
                      child: DecoratedBox(
                        decoration: BoxDecoration(border: Border.all(color: colorScheme.primary, width: 2)),
                      ),
                    ),
                ],
              ),
            );
          },
        ),
      ),
    );
  }
}

class _Original extends StatelessWidget {
  final DarkroomShot shot;
  final bool isIn;

  const _Original({required this.shot, required this.isIn});

  @override
  Widget build(BuildContext context) {
    final image = Thumbnail.fromAsset(
      key: ValueKey(shot.original.asset.heroTag),
      asset: shot.original.asset,
      fit: BoxFit.contain,
    );
    if (isIn) {
      return image;
    }
    return Opacity(
      opacity: 0.22,
      child: ColorFiltered(colorFilter: _greyscale, child: image),
    );
  }
}

class _Check extends StatelessWidget {
  final bool isIn;
  final Color color;

  const _Check({required this.isIn, required this.color});

  @override
  Widget build(BuildContext context) => Container(
    width: 24,
    height: 24,
    decoration: BoxDecoration(
      shape: BoxShape.circle,
      color: isIn ? color : const Color(0x4D000000),
      border: isIn ? null : Border.all(color: const Color(0xFFBBBBBB), width: 2),
    ),
    child: isIn ? const Icon(Icons.check, size: 16, color: Colors.white) : null,
  );
}

class _Badge extends StatelessWidget {
  final Widget child;

  const _Badge({required this.child});

  @override
  Widget build(BuildContext context) => Container(
    width: 20,
    height: 20,
    alignment: Alignment.center,
    decoration: const BoxDecoration(shape: BoxShape.circle, color: _scrim),
    child: child,
  );
}

class _Label extends StatelessWidget {
  final String text;

  const _Label(this.text);

  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 3),
    decoration: BoxDecoration(color: _scrim, borderRadius: BorderRadius.circular(4)),
    child: Text(text, style: const TextStyle(fontSize: 12, height: 1, color: Colors.white)),
  );
}

class _ExportInset extends StatelessWidget {
  final DarkroomFile export;
  final VoidCallback onTap;

  const _ExportInset({required this.export, required this.onTap});

  @override
  Widget build(BuildContext context) => Semantics(
    button: true,
    label: 'See your edit',
    child: GestureDetector(
      behavior: HitTestBehavior.opaque,
      onTap: onTap,
      child: DecoratedBox(
        decoration: BoxDecoration(
          color: Colors.white,
          borderRadius: BorderRadius.circular(3),
          boxShadow: const [BoxShadow(color: _scrim, blurRadius: 4, offset: Offset(0, 1))],
        ),
        child: Padding(
          padding: const EdgeInsets.all(1.5),
          child: ClipRRect(
            borderRadius: BorderRadius.circular(2),
            child: Thumbnail.fromAsset(asset: export.asset, size: const Size.square(160)),
          ),
        ),
      ),
    ),
  );
}
