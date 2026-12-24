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
/// The mark glides from slot to slot.
class TabEmphasis extends StatefulWidget {
  final int slotCount;

  /// The slot marked.
  final int selected;

  /// Builds the child, which gives each slot's key to the widget the mark should cover.
  final Widget Function(List<GlobalKey> slotKeys) builder;

  const TabEmphasis({super.key, required this.slotCount, required this.selected, required this.builder});

  @override
  State<TabEmphasis> createState() => _TabEmphasisState();
}

class _TabEmphasisState extends State<TabEmphasis> with SingleTickerProviderStateMixin {
  late List<GlobalKey> _slotKeys;
  late final AnimationController _position;

  @override
  void initState() {
    super.initState();
    _slotKeys = List.generate(widget.slotCount, (_) => GlobalKey());
    _position = AnimationController.unbounded(vsync: this, value: widget.selected.toDouble());
  }

  @override
  void didUpdateWidget(TabEmphasis oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.slotCount != oldWidget.slotCount) {
      _slotKeys = List.generate(widget.slotCount, (_) => GlobalKey());
    }

    if (widget.selected != oldWidget.selected) {
      unawaited(
        _position.animateTo(widget.selected.toDouble(), duration: kEmphasisGlideDuration, curve: kEmphasisGlideCurve),
      );
    }
  }

  @override
  void dispose() {
    _position.dispose();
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
  final Color accent;
  final Color neutral;

  _EmphasisPainter({
    required this.owner,
    required this.slotKeys,
    required this.position,
    required this.accent,
    required this.neutral,
  }) : super(repaint: position);

  @override
  void paint(Canvas canvas, Size size) {
    final slots = _slots();
    if (slots == null || slots.isEmpty) {
      return;
    }

    final rect = emphasisRectAt(slots, position.value);
    final shape = RRect.fromRectAndRadius(rect, Radius.circular(rect.shortestSide / 2));
    paintGradientFill(
      canvas,
      shape,
      start: accent.withValues(alpha: kEmphasisFillOpacityStart),
      end: accent.withValues(alpha: kEmphasisFillOpacityEnd),
    );
    paintGradientEdge(
      canvas,
      shape,
      width: kEmphasisEdgeWidth,
      start: accent.withValues(alpha: kEmphasisEdgeOpacityStart),
      end: neutral.withValues(alpha: kEmphasisEdgeOpacityEnd),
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
