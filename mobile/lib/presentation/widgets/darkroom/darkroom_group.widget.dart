import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:immich_mobile/domain/models/darkroom.model.dart';
import 'package:immich_mobile/presentation/widgets/images/thumbnail.widget.dart';
import 'package:intl/intl.dart';

const darkroomHeaderHeight = 56.0;

const _desaturate = ColorFilter.matrix([
  0.6, 0.35, 0.05, 0, 0, //
  0.15, 0.8, 0.05, 0, 0, //
  0.15, 0.35, 0.5, 0, 0, //
  0, 0, 0, 1, 0, //
]);

String _day(DateTime time) => DateFormat('EEE d MMM').format(time.toLocal());

String _span(DarkroomGroup group) {
  final start = group.start.toLocal();
  final end = group.end.toLocal();
  final weekday = DateFormat('EEE');
  final clock = DateFormat.Hm();
  final sameDay = start.year == end.year && start.month == end.month && start.day == end.day;
  return sameDay
      ? '${weekday.format(start)} ${clock.format(start)}–${clock.format(end)}'
      : '${weekday.format(start)} ${clock.format(start)}–${weekday.format(end)} ${clock.format(end)}';
}

/// How long passed between two groups, and the new day when it changed.
String darkroomGapText(DarkroomGroup before, DarkroomGroup after) {
  final gap = after.start.difference(before.end);
  final hours = gap.inHours;
  final minutes = gap.inMinutes % 60;
  final length = gap.inDays >= 1
      ? '${gap.inDays} d'
      : hours >= 1
      ? '$hours h${minutes > 0 ? ' $minutes m' : ''}'
      : '${gap.inMinutes} m';
  final dayChanged = _day(before.end) != _day(after.start);
  return '$length gap${dayChanged ? ' · ${_day(after.start)}' : ''}';
}

class DarkroomGap extends StatelessWidget {
  final DarkroomGroup before;
  final DarkroomGroup after;

  const DarkroomGap({super.key, required this.before, required this.after});

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 8),
    child: Text(
      darkroomGapText(before, after),
      textAlign: TextAlign.center,
      style: Theme.of(context).textTheme.bodySmall?.copyWith(color: Theme.of(context).colorScheme.onSurfaceVariant),
    ),
  );
}

/// A group's place, day, time span and how many of its shots are in, with the toggle for the whole group.
class DarkroomGroupHeader extends StatelessWidget {
  final DarkroomGroup group;
  final GroupMark mark;
  final int kept;
  final VoidCallback onToggle;

  const DarkroomGroupHeader({
    super.key,
    required this.group,
    required this.mark,
    required this.kept,
    required this.onToggle,
  });

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final total = group.shots.length;
    final count = mark == GroupMark.none ? '$total' : '$kept of $total';

    return Semantics(
      button: true,
      toggled: mark != GroupMark.none,
      child: InkWell(
        onTap: onToggle,
        borderRadius: BorderRadius.circular(8),
        child: SizedBox(
          height: darkroomHeaderHeight,
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 6),
            child: Row(
              children: [
                Expanded(
                  child: Column(
                    mainAxisAlignment: MainAxisAlignment.center,
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        group.place ?? _day(group.start),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: theme.textTheme.titleSmall,
                      ),
                      Text(
                        '${_span(group)} · $count',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: theme.textTheme.bodySmall?.copyWith(color: theme.colorScheme.onSurfaceVariant),
                      ),
                    ],
                  ),
                ),
                const SizedBox(width: 10),
                _GroupMarkCircle(mark: mark),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _GroupMarkCircle extends StatelessWidget {
  final GroupMark mark;

  const _GroupMarkCircle({required this.mark});

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final isIn = mark != GroupMark.none;
    return Container(
      width: 28,
      height: 28,
      decoration: BoxDecoration(
        shape: BoxShape.circle,
        color: isIn ? colorScheme.primary : null,
        border: Border.all(color: isIn ? colorScheme.primary : colorScheme.outline, width: 2),
      ),
      child: switch (mark) {
        GroupMark.all => Icon(Icons.check, size: 18, color: colorScheme.onPrimary),
        GroupMark.some => Icon(Icons.remove, size: 18, color: colorScheme.onPrimary),
        GroupMark.none => null,
      },
    );
  }
}

/// A group that is out: its header over a strip of its first shots, in a dashed outline. A tap anywhere brings it in.
class DarkroomStrip extends StatelessWidget {
  static const _shown = 6;

  final DarkroomGroup group;
  final VoidCallback onToggle;

  const DarkroomStrip({super.key, required this.group, required this.onToggle});

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final shots = group.shots.take(_shown).toList();

    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 4),
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: onToggle,
        child: CustomPaint(
          painter: _DashedOutline(color: colorScheme.outlineVariant),
          child: Opacity(
            opacity: 0.6,
            child: Padding(
              padding: const EdgeInsets.fromLTRB(4, 0, 4, 8),
              child: Column(
                children: [
                  IgnorePointer(
                    child: DarkroomGroupHeader(group: group, mark: GroupMark.none, kept: 0, onToggle: onToggle),
                  ),
                  Row(
                    children: [
                      for (var index = 0; index < _shown; index++) ...[
                        if (index > 0) const SizedBox(width: 2),
                        Expanded(
                          child: AspectRatio(
                            aspectRatio: 3 / 2,
                            child: index < shots.length
                                ? ClipRRect(
                                    borderRadius: BorderRadius.circular(2),
                                    child: Opacity(
                                      opacity: 0.7,
                                      child: ColorFiltered(
                                        colorFilter: _desaturate,
                                        child: Thumbnail.fromAsset(asset: shots[index].original.asset),
                                      ),
                                    ),
                                  )
                                : const SizedBox.shrink(),
                          ),
                        ),
                      ],
                    ],
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _DashedOutline extends CustomPainter {
  final Color color;

  const _DashedOutline({required this.color});

  @override
  void paint(Canvas canvas, Size size) {
    final paint = Paint()
      ..color = color
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1;
    final outline = Path()
      ..addRRect(RRect.fromRectAndRadius(Offset.zero & size, const Radius.circular(12)).deflate(0.5));
    final dashed = Path();
    for (final ui.PathMetric metric in outline.computeMetrics()) {
      for (var distance = 0.0; distance < metric.length; distance += 9) {
        dashed.addPath(metric.extractPath(distance, distance + 5), Offset.zero);
      }
    }
    canvas.drawPath(dashed, paint);
  }

  @override
  bool shouldRepaint(_DashedOutline oldDelegate) => oldDelegate.color != color;
}
