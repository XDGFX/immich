import 'package:flutter/material.dart';
import 'package:immich_mobile/presentation/widgets/surface/grained_border.dart';
import 'package:immich_mobile/presentation/widgets/timeline/constants.dart';

const Color kScrubberSurfaceColor = Color(0xB3000000);
const Color kScrubberForegroundColor = Colors.white;
const BorderSide kScrubberOutline = BorderSide(color: Color(0x33FFFFFF));

/// The area that takes the drag, which the system's back gesture is kept out of while the handle shows
const Size kScrubberThumbTouchSize = Size(48.0, kScrubberThumbHeight);

const Size _kThumbSize = Size(28.0, 60.0);
const Radius _kThumbInnerRadius = Radius.circular(14.0);
const Radius _kThumbEdgeRadius = Radius.circular(4.0);
const IconData _kThumbIcon = Icons.unfold_more_rounded;
const double _kThumbIconSize = 20.0;

/// The handle at the screen's edge, centred in its touch area
class ScrubberThumb extends StatelessWidget {
  const ScrubberThumb({super.key});

  @override
  Widget build(BuildContext context) {
    return MetaData(
      behavior: HitTestBehavior.opaque,
      child: SizedBox.fromSize(
        size: kScrubberThumbTouchSize,
        child: Align(
          alignment: AlignmentDirectional.centerEnd,
          child: Container(
            width: _kThumbSize.width,
            height: _kThumbSize.height,
            decoration: ShapeDecoration(
              color: kScrubberSurfaceColor,
              shape: context.grained(
                const RoundedRectangleBorder(
                  borderRadius: BorderRadiusDirectional.only(
                    topStart: _kThumbInnerRadius,
                    bottomStart: _kThumbInnerRadius,
                    topEnd: _kThumbEdgeRadius,
                    bottomEnd: _kThumbEdgeRadius,
                  ),
                  side: kScrubberOutline,
                ),
              ),
            ),
            child: const Icon(_kThumbIcon, size: _kThumbIconSize, color: kScrubberForegroundColor),
          ),
        ),
      ),
    );
  }
}

/// Slides [child] in from the scrubber's edge as it fades in, and drops it once hidden
class ScrubberSlideFade extends StatelessWidget {
  final Animation<double> animation;
  final Widget child;

  const ScrubberSlideFade({super.key, required this.animation, required this.child});

  @override
  Widget build(BuildContext context) {
    return AnimatedBuilder(
      animation: animation,
      builder: (context, child) => animation.value == 0.0 ? const SizedBox() : child!,
      child: SlideTransition(
        position: Tween(begin: const Offset(0.3, 0.0), end: Offset.zero).animate(animation),
        child: FadeTransition(opacity: animation, child: child),
      ),
    );
  }
}

/// The handle's touch area in physical pixels, for the back gesture exclusion, with the handle's top at [thumbTop]
Rect scrubberTouchAreaInPixels(BuildContext context, RenderBox box, double thumbTop) {
  final isScrubberOnLeft = Directionality.of(context) == TextDirection.rtl;
  final left = isScrubberOnLeft ? 0.0 : box.size.width - kScrubberThumbTouchSize.width;
  final touchArea = box.localToGlobal(Offset(left, thumbTop)) & kScrubberThumbTouchSize;
  final pixelRatio = MediaQuery.devicePixelRatioOf(context);
  return Rect.fromLTRB(
    touchArea.left * pixelRatio,
    touchArea.top * pixelRatio,
    touchArea.right * pixelRatio,
    touchArea.bottom * pixelRatio,
  );
}
