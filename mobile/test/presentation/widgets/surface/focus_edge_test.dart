import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/presentation/widgets/surface/focus_edge.widget.dart';
import 'package:immich_mobile/presentation/widgets/surface/surface_style.dart';

void main() {
  testWidgets('without a radius the edge runs round the whole child as a stadium', (tester) async {
    const size = Size(300, 48);
    final focusNode = FocusNode();
    addTearDown(focusNode.dispose);
    await tester.pumpWidget(
      MaterialApp(
        home: Material(
          child: Center(
            child: FocusEdge(
              child: SizedBox.fromSize(
                size: size,
                child: Row(
                  children: [
                    Expanded(child: TextField(focusNode: focusNode)),
                    const SizedBox(width: 48),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );

    focusNode.requestFocus();
    await tester.pump();
    await tester.pump(kFocusEdgeFadeDuration);

    final stadium = RRect.fromRectAndRadius(
      Offset.zero & size,
      Radius.circular(size.height / 2),
    ).deflate(kFocusEdgeWidth / 2);
    expect(
      find.byType(FocusEdge),
      paints..something((method, arguments) => method == #drawRRect && arguments[0] == stadium),
    );
  });
}
