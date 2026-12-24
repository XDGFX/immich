import 'package:flutter/widgets.dart';
import 'package:immich_mobile/domain/models/timeline.model.dart';
import 'package:immich_mobile/presentation/widgets/timeline/constants.dart';
import 'package:immich_mobile/presentation/widgets/timeline/fixed/row.dart';
import 'package:immich_mobile/widgets/asset_grid/thumbnail_placeholder.dart';

abstract class SegmentBuilder {
  final List<Bucket> buckets;
  final double spacing;
  final GroupAssetsBy groupBy;

  const SegmentBuilder({required this.buckets, this.spacing = kTimelineSpacing, this.groupBy = GroupAssetsBy.day});

  static double headerExtent(HeaderType header) => switch (header) {
    HeaderType.month || HeaderType.monthAndDay || HeaderType.title => kTimelineHeaderExtent + kTimelineMonthHeaderGap,
    HeaderType.day => kTimelineHeaderExtent,
    HeaderType.none => 0.0,
  };

  static Widget buildPlaceholder(
    BuildContext context,
    int count, {
    Size size = kTimelineFixedTileExtent,
    double spacing = kTimelineSpacing,
    String? Function(int index)? thumbHashAt,
  }) => RepaintBoundary(
    child: TimelineRow.fixed(
      dimension: size.height,
      spacing: spacing,
      textDirection: Directionality.of(context),
      children: List.generate(
        count,
        (index) => ThumbnailPlaceholder(width: size.width, height: size.height, thumbHash: thumbHashAt?.call(index)),
      ),
    ),
  );
}
