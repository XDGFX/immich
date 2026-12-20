import 'dart:async';

import 'package:auto_route/auto_route.dart';
import 'package:flutter/material.dart';
import 'package:immich_mobile/presentation/widgets/map/map.widget.dart';
import 'package:immich_mobile/presentation/widgets/map/map_settings_sheet.dart';
import 'package:immich_mobile/presentation/widgets/surface/floating_surface.widget.dart';
import 'package:immich_mobile/presentation/widgets/surface/surface_style.dart';
import 'package:maplibre_gl/maplibre_gl.dart';

const double _kButtonSize = 48;
const double _kButtonMarginTop = 4;

@RoutePage()
class MapPage extends StatelessWidget {
  final LatLng? initialLocation;

  const MapPage({super.key, this.initialLocation});

  Future<void> onSettingsPressed(BuildContext context) {
    return showModalBottomSheet(
      elevation: 0.0,
      showDragHandle: true,
      isScrollControlled: true,
      context: context,
      builder: (_) => const MapSettingsSheet(),
    );
  }

  @override
  Widget build(BuildContext context) {
    final top = MediaQuery.paddingOf(context).top + _kButtonMarginTop;

    return Scaffold(
      extendBodyBehindAppBar: true,
      body: Stack(
        children: [
          MapView(initialLocation: initialLocation),
          Positioned(
            left: kFloatingSurfaceMargin,
            top: top,
            child: _MapButton(icon: Icons.arrow_back_rounded, onPressed: () => context.maybePop()),
          ),
          Positioned(
            right: kFloatingSurfaceMargin,
            top: top,
            child: _MapButton(icon: Icons.more_vert_rounded, onPressed: () => onSettingsPressed(context)),
          ),
        ],
      ),
    );
  }
}

class _MapButton extends StatelessWidget {
  final IconData icon;
  final VoidCallback onPressed;

  const _MapButton({required this.icon, required this.onPressed});

  @override
  Widget build(BuildContext context) => SizedBox.square(
    dimension: _kButtonSize,
    child: FloatingSurface(
      circular: true,
      child: InkWell(onTap: onPressed, child: Icon(icon)),
    ),
  );
}
