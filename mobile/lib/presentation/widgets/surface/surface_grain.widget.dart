import 'dart:math' as math;
import 'dart:ui' as ui;

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/personal_setting.model.dart';
import 'package:immich_mobile/presentation/widgets/surface/surface_style.dart';
import 'package:immich_mobile/providers/infrastructure/personal_settings.provider.dart';

final ValueNotifier<ui.ImageShader?> _grainShader = ValueNotifier(null);
bool _isGrainStarted = false;

/// How many times the tile of noise has been made, which is once however many surfaces draw it
@visibleForTesting
int debugGrainTilesMade = 0;

/// The shader that repeats the tile of noise, holding null until the tile is ready
///
/// The first call starts making the tile, which takes a frame or two.
ValueListenable<ui.ImageShader?> grainShader() {
  if (!_isGrainStarted) {
    _isGrainStarted = true;
    _makeGrainTile();
  }
  return _grainShader;
}

void _makeGrainTile() {
  debugGrainTilesMade++;
  final random = math.Random(kGrainSeed);
  final pixels = Uint8List(kGrainTileSize * kGrainTileSize * 4);
  for (var i = 0; i < pixels.length; i += 4) {
    // Black or white by turns, so that the grain neither darkens nor lightens what it lies on. The colour is
    // premultiplied by the alpha.
    final tone = random.nextDouble() * 2 - 1;
    final alpha = (tone.abs() * 255).round();
    final value = tone < 0 ? 0 : alpha;
    pixels[i] = value;
    pixels[i + 1] = value;
    pixels[i + 2] = value;
    pixels[i + 3] = alpha;
  }

  ui.decodeImageFromPixels(pixels, kGrainTileSize, kGrainTileSize, ui.PixelFormat.rgba8888, (tile) {
    _grainShader.value = ui.ImageShader(
      tile,
      TileMode.repeated,
      TileMode.repeated,
      Matrix4.diagonal3Values(kGrainSize, kGrainSize, 1).storage,
      filterQuality: FilterQuality.low,
    );
  });
}

/// A faint grain over whatever is behind it, to take the flatness off a translucent surface
///
/// It has a layer of its own, so nothing that moves under or over it makes it paint again.
class SurfaceGrain extends ConsumerWidget {
  const SurfaceGrain({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) => ref.watch(personalSettingProvider(PersonalSetting.surfaceGrain))
      ? IgnorePointer(
          child: RepaintBoundary(child: CustomPaint(painter: _GrainPainter())),
        )
      : const SizedBox.shrink();
}

/// Lays the grain over [area], or nothing while the tile is still being made
void paintGrain(Canvas canvas, Path area) {
  final shader = grainShader().value;
  if (shader == null) {
    return;
  }

  canvas.drawPath(area, _grainPaint(shader));
}

Paint _grainPaint(ui.ImageShader shader) => Paint()
  ..shader = shader
  ..color = Colors.white.withValues(alpha: kGrainOpacity);

class _GrainPainter extends CustomPainter {
  _GrainPainter() : super(repaint: grainShader());

  @override
  void paint(Canvas canvas, Size size) {
    final shader = _grainShader.value;
    if (shader == null) {
      return;
    }

    canvas.drawRect(Offset.zero & size, _grainPaint(shader));
  }

  @override
  bool shouldRepaint(_GrainPainter oldDelegate) => false;
}
