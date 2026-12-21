import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/presentation/widgets/surface/grained_border.dart';
import 'package:immich_mobile/presentation/widgets/surface/surface_grain.widget.dart';
import 'package:immich_mobile/theme/theme_data.dart';
import 'package:immich_ui/immich_ui.dart';

void main() {
  final paintsGrain = paints
    ..something((method, arguments) => method == #drawPath && (arguments[1] as Paint).shader is ui.ImageShader);

  final surfaces = {
    'card': const Card(child: SizedBox.square(dimension: 80)),
    'chip': const Chip(label: Text('People')),
    'filled button': FilledButton(onPressed: () {}, child: const Text('Save')),
    'surface with a shape of its own': Builder(
      builder: (context) => Material(
        color: Colors.grey,
        shape: context.grained(const RoundedRectangleBorder(borderRadius: BorderRadius.all(Radius.circular(20)))),
        child: const SizedBox.square(dimension: 80),
      ),
    ),
  };

  Future<void> pumpThemed(WidgetTester tester, Widget surface, {required bool grain}) async {
    await tester.runAsync(() async {
      while (grainShader().value == null) {
        await Future<void>.delayed(const Duration(milliseconds: 10));
      }
    });
    await tester.pumpWidget(
      MaterialApp(
        theme: getThemeData(
          colorScheme: ColorScheme.fromSeed(seedColor: Colors.purple),
          locale: const Locale('en'),
          grain: grain,
        ),
        builder: (context, child) => ImmichThemeProvider(colorScheme: Theme.of(context).colorScheme, child: child!),
        home: Scaffold(body: Center(child: surface)),
      ),
    );
    await tester.pumpAndSettle();
  }

  for (final MapEntry(key: name, value: surface) in surfaces.entries) {
    testWidgets('a $name from the theme has the grain only while it is switched on', (tester) async {
      await pumpThemed(tester, surface, grain: true);
      expect(find.byWidget(surface), paintsGrain);

      await pumpThemed(tester, surface, grain: false);
      expect(find.byWidget(surface), isNot(paintsGrain));
    });
  }
}
