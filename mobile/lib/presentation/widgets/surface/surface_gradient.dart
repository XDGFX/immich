import 'dart:ui' as ui;

import 'package:flutter/painting.dart';

/// Fills [shape] with a gradient that runs from its top left to its bottom right.
void paintGradientFill(Canvas canvas, RRect shape, {required Color start, required Color end}) {
  canvas.drawRRect(shape, Paint()..shader = _across(shape, start, end));
}

/// Strokes the inside of [shape]'s outline with a gradient that runs from its top left to its bottom right.
void paintGradientEdge(Canvas canvas, RRect shape, {required double width, required Color start, required Color end}) {
  canvas.drawRRect(
    shape.deflate(width / 2),
    Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = width
      ..shader = _across(shape, start, end),
  );
}

ui.Gradient _across(RRect shape, Color start, Color end) =>
    ui.Gradient.linear(shape.outerRect.topLeft, shape.outerRect.bottomRight, [start, end]);
