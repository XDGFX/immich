import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/presentation/widgets/surface/surface_style.dart';
import 'package:immich_mobile/widgets/common/search_field.dart';

void main() {
  testWidgets('a gradient edge is drawn around the field for as long as it has the focus', (tester) async {
    final focusNode = FocusNode();
    addTearDown(focusNode.dispose);
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SearchField(hintText: 'Search', focusNode: focusNode),
        ),
      ),
    );
    final field = find.byType(SearchField);
    final paintsGradientEdge = paints
      ..something((method, arguments) => method == #drawRRect && (arguments[1] as Paint).shader != null);
    expect(field, isNot(paintsGradientEdge));

    focusNode.requestFocus();
    await tester.pump();
    await tester.pump(kFocusEdgeFadeDuration);
    expect(field, paintsGradientEdge);

    focusNode.unfocus();
    await tester.pump();
    await tester.pump(kFocusEdgeFadeDuration);
    expect(field, isNot(paintsGradientEdge));
  });
}
