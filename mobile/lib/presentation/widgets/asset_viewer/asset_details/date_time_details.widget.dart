import 'package:easy_localization/easy_localization.dart';
import 'package:flutter/material.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/utils/capture_time.dart';
import 'package:immich_mobile/extensions/build_context_extensions.dart';
import 'package:immich_mobile/extensions/datetime_extensions.dart';
import 'package:immich_mobile/presentation/actions/edit_datetime.action.dart';
import 'package:immich_mobile/presentation/widgets/asset_viewer/sheet_tile.widget.dart';
import 'package:immich_mobile/providers/infrastructure/asset_viewer/shown_time.provider.dart';

const _kSeparator = '  •  ';

class DateTimeDetails extends ConsumerWidget {
  final BaseAsset asset;

  const DateTimeDetails({super.key, required this.asset});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final editDateTime = const EditDateTimeAction(source: .viewer).create(context, ref);

    return Column(
      children: [
        SheetTile(
          title: _getDateTime(context, ref.watch(shownTimeProvider(asset))),
          titleStyle: context.textTheme.labelLarge,
          trailing: editDateTime == null ? null : const Icon(Icons.edit, size: 18),
          onTap: editDateTime?.onAction,
        ),
      ],
    );
  }

  static String _getDateTime(BuildContext ctx, ShownTime shown) {
    final alwaysUse24HourFormat = MediaQuery.alwaysUse24HourFormatOf(ctx);

    final (:wallClock, :zone) = shown;

    final date = DateFormat.yMMMEd(resolvedDateTimeLocale()).format(wallClock);
    final time = wallClock.formatTime(alwaysUse24HourFormat: alwaysUse24HourFormat);
    return zone == null ? '$date$_kSeparator$time' : '$date$_kSeparator$time $zone';
  }
}
