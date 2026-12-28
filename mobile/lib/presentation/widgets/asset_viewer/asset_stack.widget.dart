import 'package:flutter/material.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/services/timeline.service.dart';
import 'package:immich_mobile/domain/utils/stack_labels.dart';
import 'package:immich_mobile/presentation/widgets/asset_viewer/asset_stack.provider.dart';
import 'package:immich_mobile/presentation/widgets/images/thumbnail.widget.dart';
import 'package:immich_mobile/providers/asset_viewer/asset_viewer.provider.dart';
import 'package:immich_mobile/providers/infrastructure/personal_settings.provider.dart';
import 'package:immich_mobile/providers/infrastructure/timeline.provider.dart';

const double _kStackItemSize = 48;
const BorderRadius _kStackItemRadius = BorderRadius.all(Radius.circular(4));
// Clears the selected thumbnail's 2 px border.
const double _kStackLabelInset = 3;
const double _kStackLabelFontSize = 9;

class AssetStackRow extends ConsumerWidget {
  final BaseAsset asset;
  final List<BaseAsset> stack;

  /// The file of [stack] on screen.
  final BaseAsset shown;

  const AssetStackRow({super.key, required this.asset, required this.stack, required this.shown});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    if (stack.isEmpty) {
      return const SizedBox.shrink();
    }

    final hideAssetStack = ref.watch(timelineServiceProvider).origin == TimelineOrigin.trash;
    if (hideAssetStack) {
      return const SizedBox.shrink();
    }

    final showingDetails = ref.watch(assetViewerProvider.select((s) => s.showingDetails));
    if (showingDetails) {
      return const SizedBox.shrink();
    }

    final showingControls = ref.watch(assetViewerProvider.select((s) => s.showingControls));
    final double opacity =
        ref.watch(assetViewerProvider.select((s) => s.backgroundOpacity)) * (showingControls ? 1 : 0);
    final exportTimes = ref.watch(lightroomExportTimesProvider(asset)).valueOrNull ?? const <BaseAsset, DateTime>{};
    final labels = stackStripLabels([
      for (final member in stack) (name: member.name, exportedAt: exportTimes[member]),
    ], ref.watch(personalSettingsProvider));

    return IgnorePointer(
      ignoring: opacity < 1.0,
      child: AnimatedOpacity(
        opacity: opacity,
        duration: Durations.short2,
        child: Center(
          child: SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            child: Padding(
              padding: const EdgeInsets.only(left: 10.0, right: 10.0, bottom: 20.0),
              child: Row(
                mainAxisAlignment: MainAxisAlignment.center,
                spacing: 5.0,
                children: List.generate(stack.length, (i) {
                  final member = stack[i];
                  return _StackItem(
                    key: ValueKey(member.heroTag),
                    asset: member,
                    isSelected: member.refersToSameAsset(shown),
                    label: labels[i],
                  );
                }),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _StackItem extends ConsumerStatefulWidget {
  final BaseAsset asset;
  final bool isSelected;
  final String label;

  const _StackItem({super.key, required this.asset, required this.isSelected, required this.label});

  @override
  ConsumerState<_StackItem> createState() => _StackItemState();
}

class _StackItemState extends ConsumerState<_StackItem> {
  void _onTap() => ref.read(assetViewerProvider.notifier).setAsset(widget.asset);

  @override
  Widget build(BuildContext context) {
    const playIcon = Center(
      child: Icon(
        Icons.play_circle_outline_rounded,
        color: Colors.white,
        size: 16,
        shadows: [Shadow(blurRadius: 5.0, color: Color.fromRGBO(0, 0, 0, 0.6), offset: Offset.zero)],
      ),
    );
    const selectedDecoration = BoxDecoration(
      border: Border.fromBorderSide(BorderSide(color: Colors.white, width: 2)),
      borderRadius: _kStackItemRadius,
    );
    const unselectedDecoration = BoxDecoration(
      border: Border.fromBorderSide(BorderSide(color: Colors.grey, width: 0.5)),
      borderRadius: _kStackItemRadius,
    );

    Widget thumbnail = Thumbnail.fromAsset(asset: widget.asset, size: const Size.square(_kStackItemSize));
    if (widget.asset.isVideo) {
      thumbnail = Stack(children: [thumbnail, playIcon]);
    }
    if (widget.label.isNotEmpty) {
      thumbnail = Stack(
        children: [
          thumbnail,
          Positioned(
            left: _kStackLabelInset,
            right: _kStackLabelInset,
            bottom: _kStackLabelInset,
            child: Align(
              alignment: Alignment.bottomLeft,
              child: FittedBox(fit: BoxFit.scaleDown, child: _StackItemLabel(widget.label)),
            ),
          ),
        ],
      );
    }
    thumbnail = ClipRRect(borderRadius: _kStackItemRadius, child: thumbnail);
    return SizedBox(
      width: _kStackItemSize,
      height: _kStackItemSize,
      child: GestureDetector(
        onTap: _onTap,
        child: DecoratedBox(
          decoration: widget.isSelected ? selectedDecoration : unselectedDecoration,
          position: DecorationPosition.foreground,
          child: thumbnail,
        ),
      ),
    );
  }
}

class _StackItemLabel extends StatelessWidget {
  final String label;

  const _StackItemLabel(this.label);

  @override
  Widget build(BuildContext context) {
    return DecoratedBox(
      decoration: const BoxDecoration(color: Color(0xB3000000), borderRadius: BorderRadius.all(Radius.circular(2))),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 3, vertical: 1),
        child: Text(
          label,
          maxLines: 1,
          // The thumbnail does not grow with the system's font size.
          textScaler: TextScaler.noScaling,
          style: const TextStyle(
            color: Colors.white,
            fontSize: _kStackLabelFontSize,
            fontWeight: FontWeight.w500,
            letterSpacing: 0.4,
            height: 1.2,
          ),
        ),
      ),
    );
  }
}
