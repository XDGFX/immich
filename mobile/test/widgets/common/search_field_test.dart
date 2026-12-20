import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/presentation/widgets/surface/surface_style.dart';
import 'package:immich_mobile/widgets/common/search_field.dart';

void main() {
  final paintsGradientEdge = paints
    ..something((method, arguments) => method == #drawRRect && (arguments[1] as Paint).shader != null);

  Future<FocusNode> pumpField(WidgetTester tester, {bool outlined = true}) async {
    final focusNode = FocusNode();
    addTearDown(focusNode.dispose);
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SearchField(hintText: 'Search', focusNode: focusNode, outlined: outlined),
        ),
      ),
    );
    return focusNode;
  }

  Future<void> settleFocus(WidgetTester tester) async {
    await tester.pump();
    await tester.pump(kFocusEdgeFadeDuration);
  }

  testWidgets('a gradient edge is drawn around the field for as long as it has the focus', (tester) async {
    final focusNode = await pumpField(tester);
    final field = find.byType(SearchField);
    expect(field, isNot(paintsGradientEdge));

    focusNode.requestFocus();
    await settleFocus(tester);
    expect(field, paintsGradientEdge);

    focusNode.unfocus();
    await settleFocus(tester);
    expect(field, isNot(paintsGradientEdge));
  });

  testWidgets('a field without its outline leaves the focused edge to the surface around it', (tester) async {
    final focusNode = await pumpField(tester, outlined: false);

    focusNode.requestFocus();
    await settleFocus(tester);
    expect(find.byType(SearchField), isNot(paintsGradientEdge));
  });
}
