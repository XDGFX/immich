import 'dart:math' as math;

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/personal_setting.model.dart';
import 'package:immich_mobile/presentation/widgets/timeline/scrub_speed.dart';
import 'package:immich_mobile/providers/infrastructure/personal_settings.provider.dart';

// A needle at the handle's end of the gauge, and ticks leading away from it that spread out as the scrub slows
const Size kScrubGaugeSize = Size(72.0, 8.0);
const double kScrubGaugeCoarseSpacing = 3.0;
const double kScrubGaugeFineSpacing = 12.0;

/// The fineness at which the word starts to show, and at which it is fully shown
const double kScrubGaugeWordFrom = 0.65;
const double kScrubGaugeWordFull = 0.95;
const String kScrubGaugeWord = 'FINE';

const Color _kGaugeColor = Colors.white;
const double _kNeedleWidth = 1.5;
const double _kNeedleOpacity = 0.9;
const double _kTickWidth = 1.0;
const double _kTickHeight = 4.0;
const double _kTickOpacity = 0.55;
// Ticks fade to nothing this far from the needle
const double _kTickReach = 48.0;
const double _kWordOpacity = 0.7;
const TextStyle _kWordStyle = TextStyle(fontSize: 9.0, height: 1.0, fontWeight: FontWeight.w700, letterSpacing: 0.8);
// How long the gauge takes to catch up with the finger
const Duration _kGaugeEase = Duration(milliseconds: 140);

/// How fine the scrub is at [rate]: 0 at full speed, 1 at [kScrubSlowestRate], rising equally for equal ratios of rate
double scrubFineness(double rate) => math.log(rate.clamp(kScrubSlowestRate, 1.0)) / math.log(kScrubSlowestRate);

/// What the gauge shows at [fineness]: the ticks open up by equal ratios, and the word comes in at the fine end
({double tickSpacing, double wordOpacity}) scrubGaugeAt(double fineness) {
  final clamped = fineness.clamp(0.0, 1.0);
  final spacing =
      kScrubGaugeCoarseSpacing * math.pow(kScrubGaugeFineSpacing / kScrubGaugeCoarseSpacing, clamped).toDouble();
  return (
    tickSpacing: spacing,
    wordOpacity: _smoothStep((clamped - kScrubGaugeWordFrom) / (kScrubGaugeWordFull - kScrubGaugeWordFrom)),
  );
}

double _smoothStep(double t) {
  final clamped = t.clamp(0.0, 1.0);
  return clamped * clamped * (3 - 2 * clamped);
}

/// Shows how fine the scrub is, easing after [fineness] as it changes
class ScrubGauge extends ConsumerWidget {
  final ValueListenable<double> fineness;

  const ScrubGauge({super.key, required this.fineness});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    if (!ref.watch(personalSettingProvider(PersonalSetting.fineScrubbing))) {
      return const SizedBox.shrink();
    }

    final wordStyle = DefaultTextStyle.of(context).style.merge(_kWordStyle);
    final textDirection = Directionality.of(context);

    return ValueListenableBuilder<double>(
      valueListenable: fineness,
      builder: (context, target, _) => TweenAnimationBuilder<double>(
        tween: Tween(end: target),
        duration: _kGaugeEase,
        curve: Curves.easeOutCubic,
        builder: (context, shown, _) => CustomPaint(
          size: kScrubGaugeSize,
          painter: _ScrubGaugePainter(fineness: shown, wordStyle: wordStyle, textDirection: textDirection),
        ),
      ),
    );
  }
}

class _ScrubGaugePainter extends CustomPainter {
  final double fineness;
  final TextStyle wordStyle;
  final TextDirection textDirection;

  const _ScrubGaugePainter({required this.fineness, required this.wordStyle, required this.textDirection});

  @override
  void paint(Canvas canvas, Size size) {
    final gauge = scrubGaugeAt(fineness);
    final isNeedleOnLeft = textDirection == TextDirection.rtl;

    if (gauge.wordOpacity > 0) {
      final word = TextPainter(
        text: TextSpan(
          text: kScrubGaugeWord,
          style: wordStyle.copyWith(color: _kGaugeColor.withValues(alpha: _kWordOpacity * gauge.wordOpacity)),
        ),
        textDirection: textDirection,
      )..layout();
      final baseline = word.computeDistanceToActualBaseline(TextBaseline.alphabetic);
      word.paint(canvas, Offset(isNeedleOnLeft ? size.width - word.width : 0, size.height - baseline));
      word.dispose();
    }

    if (isNeedleOnLeft) {
      canvas.translate(size.width, 0);
      canvas.scale(-1, 1);
    }

    final needleX = size.width - _kNeedleWidth / 2;
    final tick = Paint()..strokeWidth = _kTickWidth;
    for (var distance = gauge.tickSpacing; distance < _kTickReach; distance += gauge.tickSpacing) {
      tick.color = _kGaugeColor.withValues(alpha: _kTickOpacity * (1 - _smoothStep(distance / _kTickReach)));
      final x = needleX - distance;
      canvas.drawLine(Offset(x, size.height - _kTickHeight), Offset(x, size.height), tick);
    }

    canvas.drawLine(
      Offset(needleX, _kNeedleWidth / 2),
      Offset(needleX, size.height - _kNeedleWidth / 2),
      Paint()
        ..strokeWidth = _kNeedleWidth
        ..strokeCap = StrokeCap.round
        ..color = _kGaugeColor.withValues(alpha: _kNeedleOpacity),
    );
  }

  @override
  bool shouldRepaint(_ScrubGaugePainter oldDelegate) =>
      oldDelegate.fineness != fineness ||
      oldDelegate.wordStyle != wordStyle ||
      oldDelegate.textDirection != textDirection;
}
