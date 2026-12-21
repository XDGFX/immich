import 'dart:math' as math;

import 'package:auto_route/auto_route.dart';
import 'package:collection/collection.dart';
import 'package:flutter/material.dart';
import 'package:flutter_hooks/flutter_hooks.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/darkroom.model.dart';
import 'package:immich_mobile/domain/utils/darkroom.dart';
import 'package:immich_mobile/presentation/widgets/darkroom/darkroom_group.widget.dart';
import 'package:immich_mobile/presentation/widgets/darkroom/darkroom_rows.dart';
import 'package:immich_mobile/presentation/widgets/darkroom/darkroom_send.dart';
import 'package:immich_mobile/presentation/widgets/darkroom/darkroom_tile.widget.dart';
import 'package:immich_mobile/providers/darkroom.provider.dart';
import 'package:immich_mobile/providers/locale_provider.dart';
import 'package:immich_mobile/providers/theme.provider.dart';
import 'package:immich_mobile/theme/theme_data.dart';
import 'package:immich_mobile/utils/bytes_units.dart';

const _tileGap = 3.0;
const _sidePadding = 6.0;

/// Reviews the shoot of [asset] and sends its originals to Lightroom.
@RoutePage()
class DarkroomPage extends ConsumerWidget {
  final BaseAsset asset;

  const DarkroomPage({super.key, required this.asset});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final theme = getThemeData(colorScheme: ref.watch(immichThemeProvider).dark, locale: ref.watch(localeProvider));
    return Theme(
      data: theme.copyWith(scaffoldBackgroundColor: Colors.black),
      child: _Darkroom(asset: asset),
    );
  }
}

class _Darkroom extends HookConsumerWidget {
  final BaseAsset asset;

  const _Darkroom({required this.asset});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final provider = darkroomProvider(asset);
    final state = ref.watch(provider);
    final controller = ref.read(provider.notifier);

    return Scaffold(
      backgroundColor: Colors.black,
      body: SafeArea(
        bottom: false,
        child: Column(
          children: [
            _TopBar(state: state, controller: controller),
            Divider(height: 1, color: Theme.of(context).colorScheme.outlineVariant),
            Expanded(
              child: !state.isOpen
                  ? const Center(child: CircularProgressIndicator())
                  : state.window.groups.isEmpty
                  ? const Center(child: Text('No photos here'))
                  : _GroupList(state: state, controller: controller),
            ),
          ],
        ),
      ),
      bottomNavigationBar: state.isOpen ? _SendBar(state: state, controller: controller) : null,
    );
  }
}

class _TopBar extends HookWidget {
  final DarkroomState state;
  final DarkroomController controller;

  const _TopBar({required this.state, required this.controller});

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final isEditing = useState(false);
    final textController = useTextEditingController();
    final chosen = state.chosen;
    final groupCount = state.includedGroups.length;
    final bytes = chosen.map((shot) => shot.original.fileSize ?? 0).sum;

    void startEditing() {
      textController.text = state.name;
      textController.selection = TextSelection(baseOffset: 0, extentOffset: textController.text.length);
      isEditing.value = true;
    }

    void commit() {
      if (!isEditing.value) {
        return;
      }
      isEditing.value = false;
      controller.rename(textController.text);
    }

    final details = [
      '${chosen.length} shot${chosen.length == 1 ? '' : 's'}',
      '$groupCount group${groupCount == 1 ? '' : 's'}',
      if (bytes > 0) formatBytes(bytes),
    ].join(' · ');

    return Padding(
      padding: const EdgeInsets.fromLTRB(4, 4, 12, 8),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const BackButton(),
          Expanded(
            child: Padding(
              padding: const EdgeInsets.only(top: 6),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  if (isEditing.value)
                    TextField(
                      controller: textController,
                      autofocus: true,
                      textInputAction: TextInputAction.done,
                      style: theme.textTheme.titleMedium,
                      decoration: const InputDecoration(isDense: true, labelText: 'Shoot name'),
                      onSubmitted: (_) => commit(),
                      onTapOutside: (_) => commit(),
                    )
                  else
                    Semantics(
                      button: true,
                      label: 'Rename shoot',
                      child: InkWell(
                        onTap: state.isOpen ? startEditing : null,
                        child: Text(
                          state.isOpen ? state.name : 'Darkroom',
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                          style: theme.textTheme.titleMedium,
                        ),
                      ),
                    ),
                  const SizedBox(height: 2),
                  if (state.isOpen)
                    Text.rich(
                      TextSpan(
                        children: [
                          if (state.customName == null)
                            TextSpan(
                              text: 'Auto-named · ',
                              style: TextStyle(color: theme.colorScheme.primary),
                            ),
                          TextSpan(text: details),
                        ],
                      ),
                      style: theme.textTheme.bodySmall?.copyWith(color: theme.colorScheme.onSurfaceVariant),
                    ),
                ],
              ),
            ),
          ),
          const SizedBox(width: 8),
          Padding(
            padding: const EdgeInsets.only(top: 6),
            child: OutlinedButton(
              style: OutlinedButton.styleFrom(
                visualDensity: VisualDensity.compact,
                padding: const EdgeInsets.symmetric(horizontal: 10),
              ),
              onPressed: () => controller.setColumns(state.columns == 2 ? 3 : 2),
              child: Text('${state.columns == 2 ? 3 : 2} across'),
            ),
          ),
        ],
      ),
    );
  }
}

class _GroupList extends HookWidget {
  final DarkroomState state;
  final DarkroomController controller;

  const _GroupList({required this.state, required this.controller});

  @override
  Widget build(BuildContext context) {
    final centerKey = useMemoized(GlobalKey.new);
    final scrollController = useScrollController();
    final hasJumped = useRef(false);
    final rows = darkroomRows(
      state.window.groups,
      members: state.members,
      columns: state.columns,
      anchorShotId: state.anchorShotId,
    );

    return LayoutBuilder(
      builder: (context, constraints) {
        final tileSize = (constraints.maxWidth - 2 * _sidePadding - (state.columns - 1) * _tileGap) / state.columns;

        if (!hasJumped.value) {
          hasJumped.value = true;
          final anchorRow = rows.below.indexWhere(
            (row) => row is DarkroomTilesRow && row.shots.any((shot) => shot.id == state.anchorShotId),
          );
          final tileRowsBefore = rows.below.take(math.max(anchorRow, 0)).whereType<DarkroomTilesRow>().length;
          final offset = darkroomHeaderHeight + tileRowsBefore * (tileSize + _tileGap) - constraints.maxHeight * 0.3;
          if (anchorRow > 0 && offset > 0) {
            WidgetsBinding.instance.addPostFrameCallback((_) {
              if (scrollController.hasClients) {
                scrollController.jumpTo(math.min(offset, scrollController.position.maxScrollExtent));
              }
            });
          }
        }

        Widget row(DarkroomRow row) => Padding(
          padding: const EdgeInsets.symmetric(horizontal: _sidePadding),
          child: switch (row) {
            DarkroomGapRow(:final before, :final after) => DarkroomGap(before: before, after: after),
            DarkroomHeaderRow(:final group) => DarkroomGroupHeader(
              group: group,
              mark: groupMark(group, state.members),
              kept: group.shots.where((shot) => isShotIn(shot, state.members)).length,
              onToggle: () => controller.toggleGroup(group),
            ),
            DarkroomStripRow(:final group) => DarkroomStrip(
              group: group,
              onToggle: () => controller.toggleGroup(group),
            ),
            DarkroomTilesRow(:final shots) => Padding(
              padding: const EdgeInsets.only(bottom: _tileGap),
              child: Row(
                children: [
                  for (var index = 0; index < state.columns; index++) ...[
                    if (index > 0) const SizedBox(width: _tileGap),
                    SizedBox.square(dimension: tileSize, child: index < shots.length ? _tile(shots[index]) : null),
                  ],
                ],
              ),
            ),
          },
        );

        return CustomScrollView(
          controller: scrollController,
          center: centerKey,
          slivers: [
            SliverList(
              delegate: SliverChildBuilderDelegate(
                (context, index) => index < rows.above.length
                    ? row(rows.above[index])
                    : _End(
                        isDone: state.window.reachedStart,
                        doneText: 'The start of your library',
                        onShown: controller.loadOlder,
                      ),
                childCount: rows.above.length + 1,
              ),
            ),
            SliverList(
              key: centerKey,
              delegate: SliverChildBuilderDelegate(
                (context, index) => index < rows.below.length
                    ? row(rows.below[index])
                    : _End(
                        isDone: state.window.reachedEnd,
                        doneText: 'Your newest photos',
                        onShown: controller.loadNewer,
                      ),
                childCount: rows.below.length + 1,
              ),
            ),
          ],
        );
      },
    );
  }

  Widget _tile(DarkroomShot shot) => DarkroomTile(
    key: ValueKey(shot.id),
    shot: shot,
    isIn: isShotIn(shot, state.members),
    isSent: isShotIn(shot, state.sent),
    isOpened: shot.id == state.anchorShotId,
    onTap: () => controller.toggleShot(shot),
  );
}

/// The end of the loaded photos, which loads more once it comes into view.
class _End extends HookWidget {
  final bool isDone;
  final String doneText;
  final Future<void> Function() onShown;

  const _End({required this.isDone, required this.doneText, required this.onShown});

  @override
  Widget build(BuildContext context) {
    useEffect(() {
      if (!isDone) {
        WidgetsBinding.instance.addPostFrameCallback((_) => onShown());
      }
      return null;
    });

    final theme = Theme.of(context);
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 16),
      child: Center(
        child: isDone
            ? Text(doneText, style: theme.textTheme.bodySmall?.copyWith(color: theme.colorScheme.onSurfaceVariant))
            : const SizedBox.square(dimension: 20, child: CircularProgressIndicator(strokeWidth: 2)),
      ),
    );
  }
}

class _SendBar extends ConsumerWidget {
  final DarkroomState state;
  final DarkroomController controller;

  const _SendBar({required this.state, required this.controller});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final theme = Theme.of(context);
    final offer = state.sendOffer;
    final chosen = state.chosen;

    Future<void> send(List<DarkroomShot> shots) =>
        sendShotsToLightroom(context, ref, controller: controller, shots: shots);

    Future<void> offerResend() async {
      if (chosen.isEmpty) {
        return;
      }
      final sentBefore = chosen.where((shot) => isShotIn(shot, state.sent)).length;
      final again = await showDialog<bool>(
        context: context,
        builder: (context) => AlertDialog(
          title: Text('Send all ${chosen.length} again?'),
          content: Text('$sentBefore of these went to Lightroom before. Use this if you removed them there.'),
          actions: [
            TextButton(onPressed: () => Navigator.of(context).pop(false), child: const Text('Cancel')),
            FilledButton(
              onPressed: () => Navigator.of(context).pop(true),
              child: Text('Send all ${chosen.length} again'),
            ),
          ],
        ),
      );
      if (again == true && context.mounted) {
        await send(chosen);
      }
    }

    final (label, detail, onPressed, isQuiet) = switch (offer) {
      NothingToSend() => ('Nothing to send', 'Include a group first', null, true),
      AllSent(:final count) => ('All in Lightroom', 'Hold to send all $count again', offerResend, true),
      SendFresh(:final shots, :final isNew, :final downloads, :final bytes) => (
        'Send ${shots.length}${isNew ? ' new' : ''} to Lightroom',
        [
          if (downloads > 0) '$downloads to download',
          if (bytes > 0) formatBytes(bytes),
          if (isNew) 'hold to resend all',
        ].join(' · '),
        () => send(shots),
        false,
      ),
    };

    final content = Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        Text(label, style: const TextStyle(fontWeight: FontWeight.w600)),
        if (detail.isNotEmpty) Text(detail, style: const TextStyle(fontSize: 12)),
      ],
    );
    final style = ButtonStyle(
      minimumSize: const WidgetStatePropertyAll(Size.fromHeight(56)),
      shape: WidgetStatePropertyAll(RoundedRectangleBorder(borderRadius: BorderRadius.circular(14))),
    );

    return DecoratedBox(
      decoration: BoxDecoration(
        border: Border(top: BorderSide(color: theme.colorScheme.outlineVariant)),
      ),
      child: SafeArea(
        top: false,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(12, 10, 12, 12),
          child: isQuiet
              ? FilledButton.tonal(
                  style: style,
                  onPressed: onPressed,
                  onLongPress: chosen.isEmpty ? null : offerResend,
                  child: content,
                )
              : FilledButton(style: style, onPressed: onPressed, onLongPress: offerResend, child: content),
        ),
      ),
    );
  }
}
