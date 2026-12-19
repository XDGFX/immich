import 'dart:async';

import 'package:flutter/material.dart';
import 'package:immich_mobile/presentation/widgets/surface/surface_gradient.dart';
import 'package:immich_mobile/presentation/widgets/surface/surface_style.dart';

/// Where the mark is when it is [position] slots along: on a slot at a whole number, and part of the way to the next
/// one in between
Rect emphasisRectAt(List<Rect> slots, double position) {
  final along = position.clamp(0.0, slots.length - 1.0);
  final from = along.floor();
  return Rect.lerp(slots[from], slots[along.ceil()], along - from)!;
}

/// Marks the selected one of the slots its child lays out, with a soft fill and a fine edge drawn behind the child
///
/// The mark glides from slot to slot. With nothing selected it fades out where it is, and it fades back in on
/// whichever slot is selected next.
class TabEmphasis extends StatefulWidget {
  final int slotCount;

  /// The slot marked, or null for none.
  final int? selected;

  /// Builds the child, which gives each slot's key to the widget the mark should cover.
  final Widget Function(List<GlobalKey> slotKeys) builder;

  const TabEmphasis({super.key, required this.slotCount, required this.selected, required this.builder});

  @override
  State<TabEmphasis> createState() => _TabEmphasisState();
}

class _TabEmphasisState extends State<TabEmphasis> with TickerProviderStateMixin {
  late List<GlobalKey> _slotKeys;
  late final AnimationController _position;
  late final AnimationController _presence;

  @override
  void initState() {
    super.initState();
    _slotKeys = List.generate(widget.slotCount, (_) => GlobalKey());
    _position = AnimationController.unbounded(vsync: this, value: (widget.selected ?? 0).toDouble());
    _presence = AnimationController(vsync: this, value: widget.selected == null ? 0 : 1);
  }

  @override
  void didUpdateWidget(TabEmphasis oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.slotCount != oldWidget.slotCount) {
      _slotKeys = List.generate(widget.slotCount, (_) => GlobalKey());
    }

    final selected = widget.selected;
    if (selected == oldWidget.selected) {
      return;
    }
    if (selected == null) {
      unawaited(_presence.animateTo(0, duration: kEmphasisGlideDuration, curve: kEmphasisGlideCurve));
      return;
    }

    if (_presence.value == 0) {
      _position.value = selected.toDouble();
    } else {
      unawaited(_position.animateTo(selected.toDouble(), duration: kEmphasisGlideDuration, curve: kEmphasisGlideCurve));
    }
    unawaited(_presence.animateTo(1, duration: kEmphasisGlideDuration, curve: kEmphasisGlideCurve));
  }

  @override
  void dispose() {
    _position.dispose();
    _presence.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;

    return CustomPaint(
      painter: _EmphasisPainter(
        owner: context,
        slotKeys: _slotKeys,
        position: _position,
        presence: _presence,
        accent: colorScheme.primary,
        neutral: colorScheme.onSurface,
      ),
      child: widget.builder(_slotKeys),
    );
  }
}

class _EmphasisPainter extends CustomPainter {
  /// The context of the widget painted on, which the slots are measured against.
  final BuildContext owner;
  final List<GlobalKey> slotKeys;
  final Animation<double> position;
  final Animation<double> presence;
  final Color accent;
  final Color neutral;

  _EmphasisPainter({
    required this.owner,
    required this.slotKeys,
    required this.position,
    required this.presence,
    required this.accent,
    required this.neutral,
  }) : super(repaint: Listenable.merge([position, presence]));

  @override
  void paint(Canvas canvas, Size size) {
    final opacity = presence.value;
    final slots = _slots();
    if (opacity == 0 || slots == null || slots.isEmpty) {
      return;
    }

    final rect = emphasisRectAt(slots, position.value);
    final shape = RRect.fromRectAndRadius(rect, Radius.circular(rect.shortestSide / 2));
    paintGradientFill(
      canvas,
      shape,
      start: accent.withValues(alpha: kEmphasisFillOpacityStart * opacity),
      end: accent.withValues(alpha: kEmphasisFillOpacityEnd * opacity),
    );
    paintGradientEdge(
      canvas,
      shape,
      width: kEmphasisEdgeWidth,
      start: accent.withValues(alpha: kEmphasisEdgeOpacityStart * opacity),
      end: neutral.withValues(alpha: kEmphasisEdgeOpacityEnd * opacity),
    );
  }

  /// Where each slot is on the widget painted on, or null while any of them has yet to be laid out
  List<Rect>? _slots() {
    final surface = owner.findRenderObject();
    final slots = <Rect>[];
    for (final key in slotKeys) {
      final slot = key.currentContext?.findRenderObject();
      if (slot is! RenderBox || !slot.hasSize) {
        return null;
      }
      slots.add(slot.localToGlobal(Offset.zero, ancestor: surface) & slot.size);
    }
    return slots;
  }

  @override
  bool? hitTest(Offset position) => false;

  @override
  bool shouldRepaint(_EmphasisPainter oldDelegate) =>
      oldDelegate.slotKeys != slotKeys || oldDelegate.accent != accent || oldDelegate.neutral != neutral;
}
