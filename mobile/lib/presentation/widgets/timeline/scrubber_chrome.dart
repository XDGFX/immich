import 'package:flutter/material.dart';
import 'package:immich_mobile/presentation/widgets/timeline/constants.dart';

const Color kScrubberSurfaceColor = Color(0xB3000000);
const Color kScrubberForegroundColor = Colors.white;
const BorderSide kScrubberOutline = BorderSide(color: Color(0x33FFFFFF));

/// The area that takes the drag, which the system's back gesture is kept out of while the handle shows
const Size kScrubberThumbTouchSize = Size(48.0, kScrubberThumbHeight);

const Size _kThumbSize = Size(5.0, 52.0);
const Size _kHeldThumbSize = Size(9.0, 64.0);
const double _kThumbEdgeGap = 6.0;
const Duration _kThumbGrowDuration = Duration(milliseconds: 150);

/// The handle at the screen's edge, centred in its touch area: a slim bar that thickens under the finger
class ScrubberThumb extends StatefulWidget {
  const ScrubberThumb({super.key});

  @override
  State<ScrubberThumb> createState() => _ScrubberThumbState();
}

class _ScrubberThumbState extends State<ScrubberThumb> {
  bool _isHeld = false;

  void _setHeld(bool isHeld) => setState(() => _isHeld = isHeld);

  @override
  Widget build(BuildContext context) {
    final size = _isHeld ? _kHeldThumbSize : _kThumbSize;
    return Listener(
      behavior: HitTestBehavior.opaque,
      onPointerDown: (_) => _setHeld(true),
      onPointerUp: (_) => _setHeld(false),
      onPointerCancel: (_) => _setHeld(false),
      child: SizedBox.fromSize(
        size: kScrubberThumbTouchSize,
        child: Align(
          alignment: AlignmentDirectional.centerEnd,
          child: AnimatedContainer(
            duration: _kThumbGrowDuration,
            curve: Curves.easeOutCubic,
            width: size.width,
            height: size.height,
            margin: const EdgeInsetsDirectional.only(end: _kThumbEdgeGap),
            decoration: const ShapeDecoration(
              color: kScrubberForegroundColor,
              shadows: [
                BoxShadow(color: Color(0x47000000), spreadRadius: 1),
                BoxShadow(color: Color(0x66000000), blurRadius: 5, offset: Offset(0, 1)),
              ],
              shape: StadiumBorder(),
            ),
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
