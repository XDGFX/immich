import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:immich_mobile/presentation/widgets/navigation/tab_emphasis.widget.dart';
import 'package:immich_mobile/presentation/widgets/surface/floating_surface.widget.dart';
import 'package:immich_mobile/presentation/widgets/surface/surface_style.dart';

const double _kBarHeight = 56;
const double _kBarInnerPadding = 6;
const double _kBarMarginTop = 8;
const double _kBarMarginBottom = 8;
const double _kItemHeight = _kBarHeight - 2 * _kBarInnerPadding;
const double _kDividerGap = 6;
const double _kDividerInset = 10;
const double _kItemPaddingHorizontal = 16;
const double _kIconSize = 24;
const double _kIconLabelGap = 6;
const double _kDisabledOpacity = 0.38;

/// How much of the bottom padding comes from something the app draws over the page, such as
/// [FloatingTabBar], and not from the system.
double bottomOverlayInset(MediaQueryData mediaQuery) =>
    math.max(0, mediaQuery.padding.bottom - mediaQuery.viewPadding.bottom);

/// Space at the end of a scroll view for whatever covers the bottom of the page.
class SliverBottomPadding extends StatelessWidget {
  const SliverBottomPadding({super.key});

  @override
  Widget build(BuildContext context) =>
      SliverPadding(padding: EdgeInsets.only(bottom: MediaQuery.paddingOf(context).bottom));
}

/// A pill of labelled destinations, with the last one as a round icon after a divider.
///
/// Only the pill takes touches, so the page behind stays usable around it. It is for a scaffold
/// that does not resize for the keyboard, and takes no room while the keyboard covers it.
class FloatingTabBar extends StatelessWidget {
  final List<NavigationDestination> destinations;
  final int selectedIndex;
  final ValueChanged<int> onDestinationSelected;

  const FloatingTabBar({
    super.key,
    required this.destinations,
    required this.selectedIndex,
    required this.onDestinationSelected,
  });

  @override
  Widget build(BuildContext context) {
    final mediaQuery = MediaQuery.of(context);
    final systemInset = math.max(mediaQuery.viewPadding.bottom, mediaQuery.systemGestureInsets.bottom);

    Widget item(int index, {required bool showLabel}) => _Destination(
      destination: destinations[index],
      selected: index == selectedIndex,
      showLabel: showLabel,
      onTap: () => onDestinationSelected(index),
    );

    final bar = Padding(
      padding: EdgeInsets.only(
        left: kFloatingSurfaceMargin,
        top: _kBarMarginTop,
        right: kFloatingSurfaceMargin,
        bottom: _kBarMarginBottom + systemInset,
      ),
      child: Row(
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          Flexible(
            child: FloatingSurface(
              child: Padding(
                padding: const EdgeInsets.all(_kBarInnerPadding),
                child: SizedBox(
                  height: _kItemHeight,
                  child: TabEmphasis(
                    slotCount: destinations.length,
                    selected: selectedIndex,
                    builder: (slotKeys) => Row(
                      mainAxisSize: MainAxisSize.min,
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        for (var i = 0; i < destinations.length - 1; i++)
                          Flexible(
                            child: KeyedSubtree(key: slotKeys[i], child: item(i, showLabel: true)),
                          ),
                        const _Divider(),
                        SizedBox.square(
                          key: slotKeys.last,
                          dimension: _kItemHeight,
                          child: item(destinations.length - 1, showLabel: false),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            ),
          ),
        ],
      ),
    );

    // Pages are not padded for a bar the keyboard covers.
    return mediaQuery.viewInsets.bottom > 0
        ? SizedOverflowBox(size: Size.zero, alignment: Alignment.bottomCenter, child: bar)
        : bar;
  }
}

class _Divider extends StatelessWidget {
  const _Divider();

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.symmetric(horizontal: _kDividerGap, vertical: _kDividerInset),
    child: ColoredBox(color: Theme.of(context).colorScheme.outlineVariant, child: const SizedBox(width: 1)),
  );
}

class _Destination extends StatelessWidget {
  final NavigationDestination destination;
  final bool selected;
  final bool showLabel;
  final VoidCallback onTap;

  const _Destination({required this.destination, required this.selected, required this.showLabel, required this.onTap});

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final colorScheme = theme.colorScheme;
    final barTheme = NavigationBarTheme.of(context);
    final states = {if (selected) WidgetState.selected, if (!destination.enabled) WidgetState.disabled};
    final labelStyle = (barTheme.labelTextStyle?.resolve(states) ?? theme.textTheme.labelLarge)?.copyWith(
      color: selected ? colorScheme.onSurface : colorScheme.onSurfaceVariant,
    );

    // Clear: a TabEmphasis behind the destinations marks the selected one.
    final Widget button = Material(
      type: MaterialType.transparency,
      shape: const StadiumBorder(),
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: destination.enabled ? onTap : null,
        child: Padding(
          padding: EdgeInsets.symmetric(horizontal: showLabel ? _kItemPaddingHorizontal : 0),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              IconTheme.merge(
                data: IconThemeData(
                  size: _kIconSize,
                  color: selected ? colorScheme.onSecondaryContainer : colorScheme.onSurfaceVariant,
                ),
                child: selected ? destination.selectedIcon ?? destination.icon : destination.icon,
              ),
              if (showLabel) ...[
                const SizedBox(width: _kIconLabelGap),
                Flexible(
                  child: Text(destination.label, maxLines: 1, overflow: TextOverflow.ellipsis, style: labelStyle),
                ),
              ],
            ],
          ),
        ),
      ),
    );

    return Semantics(
      button: true,
      selected: selected,
      enabled: destination.enabled,
      label: showLabel ? null : destination.label,
      child: destination.enabled ? button : Opacity(opacity: _kDisabledOpacity, child: button),
    );
  }
}
