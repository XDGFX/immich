// How a Lightroom export that has just arrived is shown: its tile settles into the timeline, and a chip announces it.
// Every value here is for tuning on the phone.

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/services/timeline.service.dart';
import 'package:immich_mobile/domain/utils/export_arrival.dart';
import 'package:immich_mobile/presentation/widgets/asset_viewer/asset_viewer.page.dart';
import 'package:immich_mobile/presentation/widgets/images/thumbnail.widget.dart';
import 'package:immich_mobile/presentation/widgets/surface/floating_surface.widget.dart';
import 'package:immich_mobile/presentation/widgets/surface/surface_gradient.dart';
import 'package:immich_mobile/providers/export_arrival.provider.dart';
import 'package:immich_mobile/providers/infrastructure/timeline.provider.dart';
import 'package:immich_mobile/routing/router.dart';

/// How small an arriving tile starts, as a fraction of its size.
const double kArrivalStartScale = 0.92;

/// How opaque an arriving tile starts.
const double kArrivalStartOpacity = 0.4;

/// How long an arriving tile takes to reach its full size and opacity.
const Duration kArrivalSettleDuration = Duration(milliseconds: 350);

/// How an arriving tile eases to its full size and opacity.
const Curve kArrivalSettleCurve = Curves.easeOutCubic;

/// How long the ring around an arriving tile takes to fade out.
const Duration kArrivalRingDuration = Duration(milliseconds: 1200);

/// How the ring fades out.
const Curve kArrivalRingCurve = Curves.easeOut;

/// How wide the ring is.
const double kArrivalRingWidth = 1.5;

/// How opaque the accent is where the ring starts, at the tile's top left.
const double kArrivalRingAccentOpacity = 0.9;

/// How opaque the accent is where the ring ends, at the tile's bottom right.
const double kArrivalRingEndOpacity = 0.25;

/// How long the chip stays before it fades.
const Duration kArrivalChipHold = Duration(seconds: 3);

/// How long the chip takes to slide and fade in, and to fade out.
const Duration kArrivalChipFadeDuration = Duration(milliseconds: 250);

/// How the chip eases in and out.
const Curve kArrivalChipCurve = Curves.easeOutCubic;

/// How far below its place the chip starts, as a fraction of its height.
const double kArrivalChipSlide = 0.5;

/// The gap between the chip and the bar below it.
const double kArrivalChipGap = 12.0;

/// How wide and high the export's thumbnail in the chip is.
const double kArrivalChipThumbnailSize = 28.0;

/// How rounded that thumbnail's corners are.
const double kArrivalChipThumbnailRadius = 8.0;

/// Draws a timeline tile settling in while its export is one that has just arrived; [child] is the tile.
class ArrivalSettle extends ConsumerStatefulWidget {
  final String id;
  final Widget child;

  const ArrivalSettle({super.key, required this.id, required this.child});

  @override
  ConsumerState<ArrivalSettle> createState() => _ArrivalSettleState();
}

class _ArrivalSettleState extends ConsumerState<ArrivalSettle> with SingleTickerProviderStateMixin {
  late final _controller = AnimationController(vsync: this, duration: kArrivalRingDuration);
  late final _arrivals = ref.read(exportArrivalsProvider.notifier);
  ScrollPosition? _position;

  bool get _started => _arrivals.hasSettled(widget.id);

  @override
  void initState() {
    super.initState();
    if (_started) {
      _controller.value = 1;
    }
  }

  // The viewer's route is not opaque, so the timeline under it keeps its tickers: what is on top is asked instead.
  bool _isOnTop = false;
  bool _reduceMotion = false;
  Size _screen = Size.zero;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _isOnTop = TickerMode.valuesOf(context).enabled && (ModalRoute.isCurrentOf(context) ?? true);
    _reduceMotion = MediaQuery.disableAnimationsOf(context);
    _screen = MediaQuery.sizeOf(context);
    _position?.removeListener(_startIfSeen);
    _position = _started ? null : Scrollable.maybeOf(context)?.position;
    _position?.addListener(_startIfSeen);
    WidgetsBinding.instance.addPostFrameCallback((_) => _startIfSeen());
  }

  void _startIfSeen() {
    if (!mounted || _started || !_isOnTop) {
      return;
    }
    final box = context.findRenderObject();
    if (box is! RenderBox || !box.hasSize || !box.attached) {
      return;
    }
    if (!(box.localToGlobal(Offset.zero) & box.size).overlaps(Offset.zero & _screen)) {
      return;
    }

    _arrivals.startSettling(widget.id);
    _position?.removeListener(_startIfSeen);
    _position = null;
    if (_reduceMotion) {
      _controller.value = 1;
    } else {
      unawaited(_controller.forward());
    }
  }

  @override
  void dispose() {
    _position?.removeListener(_startIfSeen);
    _controller.dispose();
    if (_started) {
      final arrivals = _arrivals;
      final id = widget.id;
      WidgetsBinding.instance.addPostFrameCallback((_) => arrivals.tileGone(id));
    }
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final settleShare = kArrivalSettleDuration.inMicroseconds / kArrivalRingDuration.inMicroseconds;

    return AnimatedBuilder(
      animation: _controller,
      child: widget.child,
      builder: (context, child) {
        final settle = kArrivalSettleCurve.transform((_controller.value / settleShare).clamp(0.0, 1.0));
        final ring = 1 - kArrivalRingCurve.transform(_controller.value);

        return Stack(
          fit: StackFit.passthrough,
          children: [
            Opacity(
              opacity: kArrivalStartOpacity + (1 - kArrivalStartOpacity) * settle,
              child: Transform.scale(scale: kArrivalStartScale + (1 - kArrivalStartScale) * settle, child: child),
            ),
            if (ring > 0)
              Positioned.fill(
                child: IgnorePointer(
                  child: CustomPaint(
                    painter: _RingPainter(
                      start: colorScheme.primary.withValues(alpha: kArrivalRingAccentOpacity * ring),
                      end: colorScheme.primary.withValues(alpha: kArrivalRingEndOpacity * ring),
                    ),
                  ),
                ),
              ),
          ],
        );
      },
    );
  }
}

/// Draws [child] settling in as an arriving tile does, without the ring, once, from when it is first built.
class SettleIn extends StatefulWidget {
  final Widget child;

  const SettleIn({super.key, required this.child});

  @override
  State<SettleIn> createState() => _SettleInState();
}

class _SettleInState extends State<SettleIn> with SingleTickerProviderStateMixin {
  late final _controller = AnimationController(vsync: this, duration: kArrivalSettleDuration);
  late final _settle = CurvedAnimation(parent: _controller, curve: kArrivalSettleCurve);

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_controller.isDismissed) {
      if (MediaQuery.disableAnimationsOf(context)) {
        _controller.value = 1;
      } else {
        unawaited(_controller.forward());
      }
    }
  }

  @override
  void dispose() {
    _settle.dispose();
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => AnimatedBuilder(
    animation: _settle,
    child: widget.child,
    builder: (context, child) => Opacity(
      opacity: kArrivalStartOpacity + (1 - kArrivalStartOpacity) * _settle.value,
      child: Transform.scale(scale: kArrivalStartScale + (1 - kArrivalStartScale) * _settle.value, child: child),
    ),
  );
}

class _RingPainter extends CustomPainter {
  final Color start;
  final Color end;

  const _RingPainter({required this.start, required this.end});

  @override
  void paint(Canvas canvas, Size size) {
    paintGradientEdge(
      canvas,
      RRect.fromRectXY(Offset.zero & size, 0, 0),
      width: kArrivalRingWidth,
      start: start,
      end: end,
    );
  }

  @override
  bool shouldRepaint(_RingPainter oldDelegate) => oldDelegate.start != start || oldDelegate.end != end;
}

/// The chip that announces exports that have just arrived, over the bar at the bottom of the page it is in.
///
/// It goes in the page's [Stack], and shows only while its page is the route on top.
class ExportArrivalChip extends ConsumerStatefulWidget {
  const ExportArrivalChip({super.key});

  @override
  ConsumerState<ExportArrivalChip> createState() => _ExportArrivalChipState();
}

class _ExportArrivalChipState extends ConsumerState<ExportArrivalChip> {
  List<LocalAsset> _shown = const [];
  bool _visible = false;
  Timer? _hold;

  bool _isOnTop = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _isOnTop = ModalRoute.isCurrentOf(context) ?? true;
    _update(ref.read(exportArrivalsProvider).chip);
  }

  // Shows [chip] while this page is on top, and hides it, unannounced, for the page that comes on top.
  void _update(List<LocalAsset> chip) {
    if (!_isOnTop || chip.isEmpty) {
      _hold?.cancel();
      _hold = null;
      _visible = false;
      return;
    }
    if (_hold != null && identical(chip, _shown)) {
      return;
    }

    _hold?.cancel();
    _hold = Timer(kArrivalChipHold, () => _done(chip));
    _shown = chip;
    _visible = true;
  }

  void _done(List<LocalAsset> chip) {
    _hold = null;
    if (mounted) {
      setState(() => _visible = false);
    }
    ref.read(exportArrivalsProvider.notifier).chipShown(chip);
  }

  Future<void> _open(LocalAsset asset) async {
    _hold?.cancel();
    _done(_shown);

    final router = ref.read(appRouterProvider);
    AssetViewer.setAsset(ref, asset);
    final route = AssetViewerRoute(
      initialIndex: 0,
      timelineService: ref.read(timelineFactoryProvider).fromAssets([asset], TimelineOrigin.deepLink),
    );
    await (router.current.name == AssetViewerRoute.name ? router.popAndPush(route) : router.push(route));
  }

  @override
  void dispose() {
    _hold?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    ref.listen(exportArrivalsProvider.select((arrivals) => arrivals.chip), (_, chip) => setState(() => _update(chip)));

    final duration = MediaQuery.disableAnimationsOf(context) ? Duration.zero : kArrivalChipFadeDuration;
    final newest = _shown.firstOrNull;

    return Positioned(
      left: 0,
      right: 0,
      bottom: MediaQuery.paddingOf(context).bottom + kArrivalChipGap,
      child: IgnorePointer(
        ignoring: !_visible,
        child: Center(
          child: AnimatedSlide(
            offset: _visible ? Offset.zero : const Offset(0, kArrivalChipSlide),
            duration: duration,
            curve: kArrivalChipCurve,
            child: AnimatedOpacity(
              opacity: _visible ? 1 : 0,
              duration: duration,
              curve: kArrivalChipCurve,
              child: newest == null
                  ? const SizedBox.shrink()
                  : FloatingSurface(
                      child: InkWell(
                        onTap: () => unawaited(_open(newest)),
                        child: Padding(
                          padding: const EdgeInsets.fromLTRB(6, 6, 14, 6),
                          child: Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              ClipRRect(
                                borderRadius: BorderRadius.circular(kArrivalChipThumbnailRadius),
                                child: SizedBox.square(
                                  dimension: kArrivalChipThumbnailSize,
                                  child: Thumbnail.fromAsset(asset: newest),
                                ),
                              ),
                              const SizedBox(width: 10),
                              Text(exportArrivalText(_shown.length), style: Theme.of(context).textTheme.labelLarge),
                            ],
                          ),
                        ),
                      ),
                    ),
            ),
          ),
        ),
      ),
    );
  }
}
