import 'package:flutter/material.dart';
import 'package:immich_mobile/extensions/build_context_extensions.dart';
import 'package:immich_mobile/extensions/theme_extensions.dart';
import 'package:immich_mobile/presentation/widgets/images/tile_blur.dart';

class ThumbnailPlaceholder extends StatelessWidget {
  final EdgeInsets margin;
  final double width;
  final double height;

  /// Shown as its colours, when known, instead of the grey.
  final String? thumbHash;

  const ThumbnailPlaceholder({
    super.key,
    this.margin = EdgeInsets.zero,
    this.width = 250,
    this.height = 250,
    this.thumbHash,
  });

  @override
  Widget build(BuildContext context) {
    final gradientColors = [
      context.colorScheme.surfaceContainer,
      context.colorScheme.surfaceContainer.darken(amount: .1),
    ];

    final thumbHash = this.thumbHash;
    if (thumbHash != null) {
      return CustomPaint(size: Size(width, height), painter: _BlurPainter(thumbHash));
    }

    return Container(
      width: width,
      height: height,
      margin: margin,
      decoration: BoxDecoration(
        gradient: LinearGradient(colors: gradientColors, begin: Alignment.topCenter, end: Alignment.bottomCenter),
      ),
    );
  }
}

class _BlurPainter extends CustomPainter {
  final String thumbHash;

  const _BlurPainter(this.thumbHash);

  @override
  void paint(Canvas canvas, Size size) {
    final blur = tileBlur(thumbHash, Offset.zero & size);
    if (blur != null) {
      canvas.drawVertices(blur, BlendMode.dst, Paint());
      blur.dispose();
    }
  }

  @override
  bool shouldRepaint(_BlurPainter old) => thumbHash != old.thumbHash;
}
