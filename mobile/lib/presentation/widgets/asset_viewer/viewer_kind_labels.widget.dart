import 'package:flutter/material.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/personal_setting.model.dart';
import 'package:immich_mobile/domain/services/timeline.service.dart';
import 'package:immich_mobile/domain/utils/made_by.dart';
import 'package:immich_mobile/domain/utils/photo_kind.dart';
import 'package:immich_mobile/extensions/build_context_extensions.dart';
import 'package:immich_mobile/presentation/widgets/asset_viewer/asset_stack.provider.dart';
import 'package:immich_mobile/providers/infrastructure/personal_settings.provider.dart';
import 'package:immich_mobile/providers/infrastructure/timeline.provider.dart';

const double _kIconSize = 12;
const double _kIconGap = 3;
const double _kDotSize = 3;
const double _kDotGap = 5;
const double _kLetterSpacing = 0.6;

const _traitLabels = {
  PhotoTrait.edited: 'EDITED',
  PhotoTrait.motion: 'MOTION',
  PhotoTrait.panorama: 'PANORAMA',
  PhotoTrait.night: 'NIGHT',
  PhotoTrait.portrait: 'PORTRAIT',
  PhotoTrait.longExposure: 'LONG EXPOSURE',
};

const _traitIcons = {
  PhotoTrait.edited: Icons.tune_rounded,
  PhotoTrait.motion: Icons.motion_photos_on_rounded,
  PhotoTrait.panorama: Icons.panorama_horizontal_rounded,
  PhotoTrait.night: Icons.nightlight_rounded,
  PhotoTrait.portrait: Icons.portrait_rounded,
  PhotoTrait.longExposure: Icons.shutter_speed_rounded,
};

IconData _formatIcon(PhotoFormat format) => switch (format) {
  .raw => Icons.camera_outlined,
  .video => Icons.videocam_outlined,
  .jpg || .heic || .png || .other => Icons.image_outlined,
};

/// What kind of file the viewer shows, under its date and time: the format, then its traits, then its place in its
/// stack. Traits give up their names, then their icons, before the format gives up anything.
class ViewerKindLabels extends ConsumerWidget {
  final BaseAsset asset;

  const ViewerKindLabels({super.key, required this.asset});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    if (!ref.watch(personalSettingProvider(PersonalSetting.viewerPhotoKind))) {
      return const SizedBox.shrink();
    }

    final asset = this.asset;
    final showsStack = ref.watch(timelineServiceProvider.select((s) => s.origin != TimelineOrigin.trash));
    final stack = showsStack
        ? ref.watch(stackChildrenNotifier(asset)).valueOrNull ?? const <BaseAsset>[]
        : const <BaseAsset>[];
    final exportTimes = ref.watch(lightroomExportTimesProvider(asset)).valueOrNull ?? const <BaseAsset, DateTime>{};
    final software = switch (asset) {
      LocalAsset() => asset.software,
      RemoteAsset() => asset.software,
    };
    final kind = photoKind(
      asset.name,
      isVideo: asset.isVideo,
      isMotionPhoto: asset.isMotionPhoto,
      isEdited: asset.isEdited,
      isAppEdit: exportTimes.containsKey(asset) || isAppEdit(name: asset.name, software: software),
      stackSize: stack.length,
      stackIndex: stack.indexWhere(asset.refersToSameAsset),
    );

    final style = context.textTheme.labelSmall?.copyWith(
      color: Colors.white70,
      fontWeight: FontWeight.w600,
      letterSpacing: _kLetterSpacing,
    );
    final semanticLabel = [
      kind.formatName,
      for (final trait in kind.traits) _traitLabels[trait]!,
      if (kind.stackPlace case (:final place, :final count)) '$place of $count',
    ].join(', ');

    return Semantics(
      label: semanticLabel,
      excludeSemantics: true,
      child: LayoutBuilder(
        builder: (context, constraints) => _KindRow(
          kind: kind,
          style: style ?? const TextStyle(),
          maxWidth: constraints.maxWidth,
          textScaler: MediaQuery.textScalerOf(context),
        ),
      ),
    );
  }
}

typedef _Plan = ({int shownTraits, bool namedTraits, bool showsStack});

class _KindRow extends StatelessWidget {
  final PhotoKind kind;
  final TextStyle style;
  final double maxWidth;
  final TextScaler textScaler;

  const _KindRow({required this.kind, required this.style, required this.maxWidth, required this.textScaler});

  String? get _stackText => switch (kind.stackPlace) {
    (:final place, :final count) => '$place/$count',
    null => null,
  };

  double _textWidth(String text) {
    final painter = TextPainter(
      text: TextSpan(text: text, style: style),
      textDirection: TextDirection.ltr,
      textScaler: textScaler,
      maxLines: 1,
    )..layout();
    final width = painter.width;
    painter.dispose();
    return width;
  }

  double _labelWidth(String text) => _kIconSize + _kIconGap + _textWidth(text);

  double _widthOf(_Plan plan) {
    final traits = kind.traits;
    final hidden = traits.length - plan.shownTraits;
    final stackText = _stackText;
    final pieces = [
      for (final trait in traits.take(plan.shownTraits))
        plan.namedTraits ? _labelWidth(_traitLabels[trait]!) : _kIconSize,
      if (hidden > 0) _textWidth('+$hidden'),
      if (plan.showsStack && stackText != null) _labelWidth(stackText),
    ];
    return _labelWidth(kind.formatName) + pieces.fold(0.0, (sum, piece) => sum + _kDotSize + _kDotGap * 2 + piece);
  }

  // A pixel spare absorbs rounding between measuring the text and laying it out.
  bool _fits(_Plan plan) => _widthOf(plan) + 1 <= maxWidth;

  List<_Plan> get _plans {
    final count = kind.traits.length;
    return [
      (shownTraits: count, namedTraits: true, showsStack: true),
      for (var shown = count; shown >= 0; shown--) (shownTraits: shown, namedTraits: false, showsStack: true),
      (shownTraits: 0, namedTraits: false, showsStack: false),
    ];
  }

  @override
  Widget build(BuildContext context) {
    final plans = _plans;
    final plan = plans.firstWhere(_fits, orElse: () => plans.last);
    final hidden = kind.traits.length - plan.shownTraits;
    final stackText = _stackText;

    final pieces = <Widget>[
      for (final trait in kind.traits.take(plan.shownTraits))
        plan.namedTraits
            ? _Label(icon: _traitIcons[trait]!, text: _traitLabels[trait]!, style: style)
            : Icon(_traitIcons[trait], size: _kIconSize, color: style.color),
      if (hidden > 0) Text('+$hidden', style: style, maxLines: 1, softWrap: false),
      if (plan.showsStack && stackText != null) _Label(icon: Icons.burst_mode_rounded, text: stackText, style: style),
    ];

    final row = Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        _Label(
          icon: _formatIcon(kind.format),
          text: kind.formatName,
          style: style.copyWith(color: Colors.white),
        ),
        for (final piece in pieces) ...[const _Dot(), piece],
      ],
    );
    return _fits(plan) ? row : FittedBox(fit: BoxFit.scaleDown, child: row);
  }
}

class _Label extends StatelessWidget {
  final IconData icon;
  final String text;
  final TextStyle style;

  const _Label({required this.icon, required this.text, required this.style});

  @override
  Widget build(BuildContext context) {
    return Row(
      mainAxisSize: MainAxisSize.min,
      spacing: _kIconGap,
      children: [
        Icon(icon, size: _kIconSize, color: style.color),
        Text(text, style: style, maxLines: 1, softWrap: false),
      ],
    );
  }
}

class _Dot extends StatelessWidget {
  const _Dot();

  @override
  Widget build(BuildContext context) {
    return const Padding(
      padding: EdgeInsets.symmetric(horizontal: _kDotGap),
      child: DecoratedBox(
        decoration: BoxDecoration(color: Colors.white38, shape: BoxShape.circle),
        child: SizedBox.square(dimension: _kDotSize),
      ),
    );
  }
}
