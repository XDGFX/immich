import 'dart:async';
import 'dart:math' as math;

import 'package:easy_localization/easy_localization.dart';
import 'package:flutter/material.dart';
import 'package:flutter_hooks/flutter_hooks.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/locked_view.model.dart';
import 'package:immich_mobile/domain/models/timeline.model.dart';
import 'package:immich_mobile/extensions/build_context_extensions.dart';
import 'package:immich_mobile/extensions/datetime_extensions.dart';
import 'package:immich_mobile/extensions/theme_extensions.dart';
import 'package:immich_mobile/presentation/widgets/locked_folder/locked_view_bar.widget.dart';
import 'package:immich_mobile/presentation/widgets/surface/surface_style.dart';
import 'package:immich_mobile/presentation/widgets/timeline/constants.dart';
import 'package:immich_mobile/providers/haptic_feedback.provider.dart';
import 'package:immich_mobile/providers/infrastructure/readonly_mode.provider.dart';
import 'package:immich_mobile/providers/infrastructure/timeline.provider.dart';
import 'package:immich_mobile/providers/timeline/multiselect.provider.dart';

const double _kMonthFontSize = 15;
const double _kDayFontSize = 13;
const double _kMonthDayGap = 8;
const double _kTitleGap = 8;
const double _kHeaderPaddingLeft = 12;
const double _kHeaderPaddingRight = 16;
// No taller than kTimelineHeaderExtent, or the header overlaps the first row of the grid.
const double _kBulkSelectButtonSize = 36;
const double _kBulkSelectIconSize = 22;

class TimelineHeader extends HookWidget {
  final Bucket bucket;
  final HeaderType header;
  final double height;
  final int assetOffset;

  const TimelineHeader({
    super.key,
    required this.bucket,
    required this.header,
    required this.height,
    required this.assetOffset,
  });

  String _formatMonth(DateTime date) {
    final formatter = date.year == DateTime.now().year
        ? DateFormat.MMMM(resolvedDateTimeLocale())
        : DateFormat.yMMMM(resolvedDateTimeLocale());
    return formatter.format(date);
  }

  String _formatDay(DateTime date) {
    final formatter = DateFormat.yMMMEd(resolvedDateTimeLocale());
    return formatter.format(date);
  }

  @override
  Widget build(BuildContext context) {
    final bucket = this.bucket;
    if (bucket is TitledBucket) {
      return Container(
        height: height,
        alignment: AlignmentDirectional.bottomStart,
        padding: const EdgeInsets.symmetric(horizontal: kFloatingSurfaceMargin, vertical: _kTitleGap),
        child: Text(
          bucket.title,
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
          style: context.textTheme.labelLarge?.copyWith(fontSize: _kMonthFontSize),
        ),
      );
    }

    final (title, day) = switch (bucket) {
      _ when header == HeaderType.none => (null, null),
      TimeBucket(:final date) => (_formatMonth(date), _formatDay(date)),
      LockedKindBucket(:final kind) => (kind.label(context), null),
      _ => (null, null),
    };
    if (title == null) {
      return const SizedBox.shrink();
    }

    final isMonthHeader = header == HeaderType.month || header == HeaderType.monthAndDay;
    final isDayHeader = day != null && (header == HeaderType.day || header == HeaderType.monthAndDay);

    // The row sits at the bottom of the extent, so any extent beyond one row is space above it.
    return SizedBox(
      height: height,
      child: Align(
        alignment: Alignment.bottomCenter,
        child: SizedBox(
          height: math.min(height, kTimelineHeaderExtent),
          child: Padding(
            padding: const EdgeInsets.only(left: _kHeaderPaddingLeft, right: _kHeaderPaddingRight),
            child: Row(
              children: [
                Expanded(
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.baseline,
                    textBaseline: TextBaseline.alphabetic,
                    children: [
                      if (isMonthHeader)
                        Flexible(
                          child: Text(
                            toBeginningOfSentenceCase(title),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: context.textTheme.labelLarge?.copyWith(fontSize: _kMonthFontSize),
                          ),
                        ),
                      if (isMonthHeader && isDayHeader) const SizedBox(width: _kMonthDayGap),
                      if (isDayHeader)
                        Flexible(
                          child: Text(
                            toBeginningOfSentenceCase(day),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: context.textTheme.labelLarge?.copyWith(
                              fontSize: _kDayFontSize,
                              color: context.colorScheme.onSurfaceSecondary,
                            ),
                          ),
                        ),
                    ],
                  ),
                ),
                _BulkSelectIconButton(bucket: bucket, assetOffset: assetOffset),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _BulkSelectIconButton extends ConsumerWidget {
  final Bucket bucket;
  final int assetOffset;

  const _BulkSelectIconButton({required this.bucket, required this.assetOffset});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    List<BaseAsset> bucketAssets;
    try {
      bucketAssets = ref.watch(timelineServiceProvider).getAssets(assetOffset, bucket.assetCount);
    } catch (e) {
      bucketAssets = <BaseAsset>[];
    }

    final isReadonlyModeEnabled = ref.watch(readonlyModeProvider);
    final isAllSelected = ref.watch(
      multiSelectProvider.select(
        (state) => bucketAssets.isNotEmpty && bucketAssets.every(state.selectedAssets.contains),
      ),
    );

    return isReadonlyModeEnabled
        ? const SizedBox.shrink()
        : IconButton(
            padding: EdgeInsets.zero,
            constraints: const BoxConstraints.tightFor(width: _kBulkSelectButtonSize, height: _kBulkSelectButtonSize),
            style: IconButton.styleFrom(tapTargetSize: MaterialTapTargetSize.shrinkWrap),
            onPressed: () {
              unawaited(ref.read(multiSelectProvider.notifier).toggleBucketSelection(assetOffset, bucket.assetCount));
              ref.read(hapticFeedbackProvider.notifier).heavyImpact();
            },
            icon: isAllSelected
                ? Icon(Icons.check_circle_rounded, size: _kBulkSelectIconSize, color: context.primaryColor)
                : Icon(
                    Icons.check_circle_outline_rounded,
                    size: _kBulkSelectIconSize,
                    color: context.colorScheme.onSurfaceSecondary,
                  ),
          );
  }
}
