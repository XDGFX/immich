import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:fluttertoast/fluttertoast.dart';
import 'package:immich_mobile/extensions/build_context_extensions.dart';
import 'package:immich_mobile/presentation/widgets/surface/floating_surface.widget.dart';
import 'package:immich_mobile/presentation/widgets/surface/surface_style.dart';

enum ToastType { info, success, error }

const Color _kSuccessColor = Color.fromARGB(255, 78, 140, 124);
const double _kGapAboveTabBar = 12;
const double _kTabBarHeight = 72;
const double _kTopOffset = 150;

class ImmichToast {
  static void show({
    required BuildContext context,
    required String msg,
    ToastType toastType = ToastType.info,
    ToastGravity gravity = ToastGravity.BOTTOM,
    int durationInSecond = 3,
  }) {
    final fToast = FToast();
    fToast.init(context);

    final color = switch (toastType) {
      ToastType.info => context.colorScheme.primary,
      ToastType.success => _kSuccessColor,
      ToastType.error => context.colorScheme.error,
    };

    final icon = switch (toastType) {
      ToastType.info => Icons.info_outline_rounded,
      ToastType.success => Icons.check_circle_rounded,
      ToastType.error => Icons.error_outline_rounded,
    };

    fToast.showToast(
      child: FloatingSurface(
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 20.0, vertical: 12.0),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(icon, color: color),
              const SizedBox(width: 12.0),
              Flexible(
                child: Text(
                  msg,
                  style: TextStyle(color: color, fontWeight: FontWeight.w600, fontSize: 14),
                ),
              ),
            ],
          ),
        ),
      ),
      positionedToastBuilder: (context, child, gravity) {
        final mediaQuery = MediaQuery.of(context);
        final systemInset = math.max(mediaQuery.viewPadding.bottom, mediaQuery.systemGestureInsets.bottom);
        final isTop = gravity == ToastGravity.TOP;
        return Positioned(
          top: isTop ? _kTopOffset : null,
          bottom: isTop ? null : systemInset + _kTabBarHeight + _kGapAboveTabBar + mediaQuery.viewInsets.bottom,
          left: kFloatingSurfaceMargin,
          right: kFloatingSurfaceMargin,
          child: IgnorePointer(child: Center(child: child)),
        );
      },
      gravity: gravity,
      toastDuration: Duration(seconds: durationInSecond),
    );
  }
}
