import 'package:flutter/material.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/events.model.dart';
import 'package:immich_mobile/domain/models/personal_setting.model.dart';
import 'package:immich_mobile/domain/utils/event_stream.dart';
import 'package:immich_mobile/extensions/build_context_extensions.dart';
import 'package:immich_mobile/extensions/datetime_extensions.dart';
import 'package:immich_mobile/presentation/widgets/timeline/jump_to_date.model.dart';
import 'package:immich_mobile/presentation/widgets/timeline/timeline.state.dart';
import 'package:immich_mobile/providers/infrastructure/personal_settings.provider.dart';
import 'package:intl/intl.dart' show DateFormat;

/// An app bar action for a timeline's own app bar, which opens a sheet of the timeline's years and months
class JumpToDateButton extends ConsumerWidget {
  const JumpToDateButton({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    if (!ref.watch(personalSettingProvider(PersonalSetting.jumpToMonth))) {
      return const SizedBox.shrink();
    }

    return IconButton(
      tooltip: 'Jump to date',
      icon: const Icon(Icons.calendar_month_outlined),
      onPressed: () async {
        final segments = ref.read(timelineSegmentProvider).valueOrNull ?? const [];
        final date = await showModalBottomSheet<DateTime>(
          context: context,
          backgroundColor: context.colorScheme.surface,
          showDragHandle: true,
          builder: (_) => JumpToDateSheet(years: groupBucketsByYear(segments.map((segment) => segment.bucket))),
        );
        if (date != null) {
          EventStream.shared.emit(ScrollToDateEvent(date));
        }
      },
    );
  }
}

/// Lists [years], then the months of the chosen year, and pops with the start of the chosen month
class JumpToDateSheet extends StatefulWidget {
  final List<JumpYear> years;

  const JumpToDateSheet({super.key, required this.years});

  @override
  State<JumpToDateSheet> createState() => _JumpToDateSheetState();
}

class _JumpToDateSheetState extends State<JumpToDateSheet> {
  JumpYear? _year;

  @override
  Widget build(BuildContext context) {
    final year = _year;
    final Widget content;
    if (widget.years.isEmpty) {
      content = const Padding(
        padding: EdgeInsets.fromLTRB(16, 0, 16, 24),
        child: Text('The timeline has no dated photos.'),
      );
    } else if (year == null) {
      content = ListView(
        shrinkWrap: true,
        children: [
          for (final listed in widget.years)
            ListTile(
              title: Text('${listed.year}'),
              trailing: Text('${listed.assetCount}', style: context.textTheme.bodyMedium),
              onTap: () => setState(() => _year = listed),
            ),
        ],
      );
    } else {
      content = _MonthGrid(year: year);
    }

    return SafeArea(
      child: AnimatedSize(
        duration: Durations.short4,
        alignment: Alignment.topCenter,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            ListTile(
              leading: year == null
                  ? null
                  : IconButton(
                      tooltip: 'All years',
                      icon: const Icon(Icons.arrow_back_rounded),
                      onPressed: () => setState(() => _year = null),
                    ),
              title: Text(year == null ? 'Jump to date' : '${year.year}', style: context.textTheme.titleMedium),
            ),
            Flexible(child: content),
          ],
        ),
      ),
    );
  }
}

class _MonthGrid extends StatelessWidget {
  final JumpYear year;

  const _MonthGrid({required this.year});

  @override
  Widget build(BuildContext context) {
    final monthName = DateFormat.MMM(resolvedDateTimeLocale());

    return GridView.count(
      shrinkWrap: true,
      crossAxisCount: 4,
      childAspectRatio: 1.4,
      padding: const EdgeInsets.fromLTRB(12, 0, 12, 12),
      children: [
        for (final month in year.months)
          TextButton(
            onPressed: month.start == null ? null : () => Navigator.of(context).pop(month.start),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(monthName.format(DateTime(year.year, month.month))),
                Text(
                  month.start == null ? '' : '${month.assetCount}',
                  style: const TextStyle(fontSize: 11, fontWeight: FontWeight.normal),
                ),
              ],
            ),
          ),
      ],
    );
  }
}
