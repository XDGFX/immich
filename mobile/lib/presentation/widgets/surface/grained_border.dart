import 'package:flutter/material.dart';
import 'package:immich_mobile/presentation/widgets/surface/surface_grain.widget.dart';

/// [shape] with the grain laid over its inside, so that a stock component given it through the theme has the same
/// texture as the floating surfaces
///
/// Only a component with a fill should have it: on a transparent one the grain would show a shape that isn't there.
class GrainedBorder extends OutlinedBorder {
  final OutlinedBorder shape;

  GrainedBorder(this.shape) : super(side: shape.side);

  @override
  EdgeInsetsGeometry get dimensions => shape.dimensions;

  @override
  Path getInnerPath(Rect rect, {TextDirection? textDirection}) =>
      shape.getInnerPath(rect, textDirection: textDirection);

  @override
  Path getOuterPath(Rect rect, {TextDirection? textDirection}) =>
      shape.getOuterPath(rect, textDirection: textDirection);

  @override
  void paint(Canvas canvas, Rect rect, {TextDirection? textDirection}) {
    paintGrain(canvas, shape.getInnerPath(rect, textDirection: textDirection));
    shape.paint(canvas, rect, textDirection: textDirection);
  }

  @override
  GrainedBorder copyWith({BorderSide? side}) => GrainedBorder(shape.copyWith(side: side));

  @override
  GrainedBorder scale(double t) => GrainedBorder(shape.scale(t) as OutlinedBorder);

  @override
  ShapeBorder? lerpFrom(ShapeBorder? a, double t) =>
      _grainedIf(a is GrainedBorder || t >= 0.5, ShapeBorder.lerp(a is GrainedBorder ? a.shape : a, shape, t));

  @override
  ShapeBorder? lerpTo(ShapeBorder? b, double t) =>
      _grainedIf(b is GrainedBorder || t < 0.5, ShapeBorder.lerp(shape, b is GrainedBorder ? b.shape : b, t));

  static ShapeBorder? _grainedIf(bool grained, ShapeBorder? shape) =>
      grained && shape is OutlinedBorder ? GrainedBorder(shape) : shape;

  @override
  bool operator ==(Object other) => other is GrainedBorder && other.shape == shape;

  @override
  int get hashCode => Object.hash(GrainedBorder, shape);
}

/// Whether the surfaces have the grain, carried by the theme for the surfaces that set their own shape
class SurfaceGrainTheme extends ThemeExtension<SurfaceGrainTheme> {
  final bool grain;

  const SurfaceGrainTheme({required this.grain});

  @override
  SurfaceGrainTheme copyWith({bool? grain}) => SurfaceGrainTheme(grain: grain ?? this.grain);

  @override
  SurfaceGrainTheme lerp(SurfaceGrainTheme? other, double t) => t < 0.5 || other == null ? this : other;
}

extension GrainedSurface on BuildContext {
  /// [shape], with the grain over its inside while the grain is switched on
  OutlinedBorder grained(OutlinedBorder shape) =>
      Theme.of(this).extension<SurfaceGrainTheme>()?.grain ?? false ? GrainedBorder(shape) : shape;
}
