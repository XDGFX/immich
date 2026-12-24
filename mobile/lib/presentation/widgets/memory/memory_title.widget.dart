import 'package:flutter/material.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/memory.model.dart';
import 'package:immich_mobile/extensions/datetime_extensions.dart';
import 'package:immich_mobile/extensions/object_extensions.dart';
import 'package:immich_mobile/generated/translations.g.dart';
import 'package:intl/intl.dart';

/// [asset] adds the age at that asset to birthday titles
String getMemoryTitle(Translations t, Memory memory, {RemoteAsset? asset, bool preferDate = false}) =>
    switch (memory.type) {
      MemoryTypeEnum.onThisDay =>
        preferDate
            ? DateFormat.yMMMMd(resolvedDateTimeLocale()).format(memory.memoryAt)
            : t.years_ago(years: DateTime.now().year - (memory.data.year ?? memory.memoryAt.year)),
      MemoryTypeEnum.birthday => _getBirthdayTitle(t, memory.data, asset),
      MemoryTypeEnum.collection => memory.data.title ?? t.unknown,
    };

String _getBirthdayTitle(Translations t, MemoryData data, RemoteAsset? asset) {
  final name = data.personName;
  if (name == null || name.isEmpty) {
    return t.unknown;
  }

  final birthYear = data.year;
  final age = birthYear == null ? null : asset?.let((asset) => asset.createdAt.toLocal().year - birthYear);
  if (age == null || age < 1) {
    return t.birthday_memory_title(name: name);
  }

  return t.birthday_memory_title_with_age(name: name, age: age);
}

class MemoryTitle extends StatelessWidget {
  final Memory memory;
  final TextStyle? style;

  /// If true, the title will prefer to display a full date, if that is an option (onThisDay)
  final bool preferDate;

  const MemoryTitle({super.key, required this.memory, this.style, this.preferDate = false});

  @override
  Widget build(BuildContext context) {
    final title = getMemoryTitle(context.t, memory, preferDate: preferDate);
    final subtitle = memory.data.subtitle;
    if (memory.type == MemoryTypeEnum.onThisDay) {
      return Text(title, style: style);
    }

    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        if (memory.type == MemoryTypeEnum.birthday) ...[
          Icon(Icons.cake_rounded, color: style?.color, size: 20),
          const SizedBox(height: 4),
        ],
        Text(title, style: style, maxLines: 2, overflow: TextOverflow.ellipsis),
        if (subtitle != null)
          Text(
            subtitle,
            style: style?.copyWith(fontSize: (style?.fontSize ?? 15) * 0.8, fontWeight: FontWeight.w400),
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
          ),
      ],
    );
  }
}
